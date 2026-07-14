import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { runWorker } from "./adapters.js";
import { discoverAvailableModels, validateRouteModels } from "./capabilities.js";
import { classifyTask } from "./classification.js";
import { loadConfig } from "./config.js";
import { capturePatch, createWorktree, inspectRepository, removeWorktree } from "./git.js";
import { executeRun, prepareRun } from "./orchestrator.js";
import { planRoute } from "./routing.js";
import { renderImplementationPrompt } from "./prompts.js";
import { grantRunApproval } from "./state.js";
import type { TaskSpec, VerificationResult, WorkerUsage } from "./types.js";
import { runVerification } from "./verification.js";

const taskSchema = z.object({
  name: z.string().min(1),
  objective: z.string().min(1),
  files: z.array(z.string()).default([]),
  interfaces: z.array(z.string()).default([]),
  constraints: z.array(z.string()).default([]),
  acceptance: z.array(z.string().min(1)).min(1),
  postCompletionChecks: z.array(z.string().min(1)).default([]),
  risk: z.enum(["tiny", "routine", "high", "critical"]).optional(),
});

const manifestSchema = z.object({
  version: z.literal(1),
  repositoryPath: z.string().min(1),
  configPath: z.string().optional(),
  maxAiCreditsPerSession: z.number().int().min(30),
  infrastructureRetries: z.number().int().min(0).max(5).default(2),
  repetitions: z.number().int().min(1).max(10).default(1),
  tasks: z.array(taskSchema).min(1),
});

export type BenchmarkManifest = z.infer<typeof manifestSchema>;

interface LaneMetrics {
  status: "accepted" | "rejected" | "failed" | "inconclusive";
  wallClockMs: number;
  firstAttemptAcceptance: boolean;
  requestedModel: string;
  resolvedModels: string[];
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  aiCredits?: number;
  nanoAiu?: number;
  premiumRequests?: number;
  escalations: number;
  retries: number;
  defectsAfterCompletion: number;
  humanInterventions: number;
  modelCalls: number;
  infrastructureRetries: number;
  patchApplied: boolean;
  verification: VerificationResult[];
  postCompletionChecks: VerificationResult[];
  patchMetrics?: { filesChanged: number; linesAdded: number; linesDeleted: number };
  error?: string;
}

export interface BenchmarkResult {
  version: 1;
  createdAt: string;
  benchmarkSignature: string;
  repository: { root: string; head: string; branch: string };
  maxAiCreditsPerSession: number;
  tasks: Array<{ name: string; auto: LaneMetrics; orchestrator: LaneMetrics }>;
  notes: string[];
}

function totalUsage(usages: Array<WorkerUsage | undefined>): Pick<LaneMetrics, "inputTokens" | "outputTokens" | "cacheReadTokens" | "aiCredits" | "nanoAiu" | "premiumRequests"> {
  const sum = (field: keyof WorkerUsage) => {
    const values = usages.map((usage) => usage?.[field]).filter((value): value is number => typeof value === "number");
    return values.length > 0 ? values.reduce((total, value) => total + value, 0) : undefined;
  };
  const values = {
    inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"), cacheReadTokens: sum("cacheReadTokens"),
    aiCredits: sum("aiCredits"), nanoAiu: sum("totalNanoAiu"), premiumRequests: sum("premiumRequests"),
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as ReturnType<typeof totalUsage>;
}

function failedCount(results: VerificationResult[]): number {
  return results.filter((result) => !result.passed).length;
}

export async function loadBenchmarkManifest(path: string): Promise<BenchmarkManifest> {
  return manifestSchema.parse(parse(await readFile(resolve(path), "utf8")));
}

async function loadBenchmarkCheckpoint(
  outputPath: string,
  repository: BenchmarkResult["repository"],
  maxAiCreditsPerSession: number,
  scheduledNames: string[],
  benchmarkSignature: string,
): Promise<BenchmarkResult | undefined> {
  let checkpoint: BenchmarkResult;
  try {
    checkpoint = JSON.parse(await readFile(outputPath, "utf8")) as BenchmarkResult;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error(`Cannot resume benchmark from ${outputPath}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (checkpoint.version !== 1 || !Array.isArray(checkpoint.tasks) || !Array.isArray(checkpoint.notes)) {
    throw new Error(`Cannot resume benchmark from ${outputPath}: invalid checkpoint shape.`);
  }
  if (checkpoint.repository?.root !== repository.root || checkpoint.repository?.head !== repository.head) {
    throw new Error(`Cannot resume benchmark from ${outputPath}: repository identity does not match.`);
  }
  if (checkpoint.maxAiCreditsPerSession !== maxAiCreditsPerSession) {
    throw new Error(`Cannot resume benchmark from ${outputPath}: AI-credit cap does not match.`);
  }
  if (checkpoint.benchmarkSignature !== benchmarkSignature) {
    throw new Error(`Cannot resume benchmark from ${outputPath}: manifest or effective configuration does not match.`);
  }
  if (checkpoint.tasks.length > scheduledNames.length || checkpoint.tasks.some((task, index) => task.name !== scheduledNames[index])) {
    throw new Error(`Cannot resume benchmark from ${outputPath}: completed tasks are not a prefix of this manifest.`);
  }
  return checkpoint;
}

export async function runBenchmark(manifest: BenchmarkManifest, outputPath: string): Promise<BenchmarkResult> {
  outputPath = resolve(outputPath);
  const repository = await inspectRepository(resolve(manifest.repositoryPath));
  const config = await loadConfig(repository.root, manifest.configPath);
  const benchmarkRoot = join(dirname(resolve(outputPath)), `.benchmark-${Date.now()}`);
  await mkdir(benchmarkRoot, { recursive: true });
  const benchmarkConfigPath = join(benchmarkRoot, "orchestrator.config.yaml");
  const benchmarkConfig = {
    ...config,
    copilotMaxAiCredits: manifest.maxAiCreditsPerSession,
    roles: Object.fromEntries(Object.entries(config.roles).map(([name, role]) => [name, { ...role, maxAiCredits: manifest.maxAiCreditsPerSession }])),
  };
  const benchmarkSignature = createHash("sha256").update(JSON.stringify({ repository, manifest, benchmarkConfig })).digest("hex");
  await writeFile(benchmarkConfigPath, stringify(benchmarkConfig), "utf8");
  const availableModels = await discoverAvailableModels(repository.root);
  for (const task of manifest.tasks) {
    const spec: TaskSpec = {
      objective: task.objective, files: task.files, interfaces: task.interfaces,
      constraints: task.constraints, verification: task.acceptance,
    };
    const classification = classifyTask(spec, task.risk);
    validateRouteModels(config, planRoute(config, classification, spec.verification), availableModels, false);
  }
  const scheduledTasks = Array.from({ length: manifest.repetitions }, (_, repetition) =>
    manifest.tasks.map((task) => ({ ...task, repetition: repetition + 1 }))).flat();
  const scheduledNames = scheduledTasks.map((task) => `${task.name}#${task.repetition}`);
  const result: BenchmarkResult = await loadBenchmarkCheckpoint(
    outputPath, repository, manifest.maxAiCreditsPerSession, scheduledNames, benchmarkSignature,
  ) ?? {
    version: 1,
    createdAt: new Date().toISOString(),
    benchmarkSignature,
    repository,
    maxAiCreditsPerSession: manifest.maxAiCreditsPerSession,
    tasks: [],
    notes: [
      "Both lanes start from the same Git commit and receive the same task specification and acceptance commands.",
      "AI credits, nano-AIU, premium requests, and tokens are reported only when Agency Copilot emits them; units are not converted.",
      "Defects after completion are failures in postCompletionChecks, which are withheld from both implementation prompts.",
      "Human interventions count is zero because benchmark lanes run non-interactively with ask_user disabled.",
      "The manifest supplies a finished task specification, so this benchmark measures execution lanes and excludes the interactive architect session used to create that specification.",
      "Transient DNS, authentication-validation, connection, service, and rate-limit failures are retried symmetrically and marked inconclusive if retries are exhausted.",
      "Lane order alternates by task to reduce first-run and temporal network bias.",
    ],
  };

  for (let index = result.tasks.length; index < scheduledTasks.length; index += 1) {
    const task = scheduledTasks[index]!;
    const taskRoot = join(benchmarkRoot, `${String(index + 1).padStart(3, "0")}-${task.name.replace(/[^a-z0-9_-]+/gi, "-")}`);
    const autoWorktree = join(taskRoot, "auto");
    const orchestratorWorktree = join(taskRoot, "orchestrator");
    await mkdir(taskRoot, { recursive: true });
    await createWorktree(repository, autoWorktree);
    await createWorktree(repository, orchestratorWorktree);
    try {
      const spec: TaskSpec = {
        objective: task.objective,
        files: task.files,
        interfaces: task.interfaces,
        constraints: task.constraints,
        verification: task.acceptance,
      };
      const verificationOptions = {
        timeoutMs: config.security.verificationTimeoutSeconds * 1000,
        allowedExecutables: config.security.allowedVerificationExecutables,
      };
      const postCompletionOptions = { ...verificationOptions, stopOnFailure: false };

      const runAuto = async (): Promise<LaneMetrics> => {
        const started = Date.now();
        let infrastructureRetries = 0;
        for (let attempt = 0; attempt <= manifest.infrastructureRetries; attempt += 1) {
          const worker = await runWorker(
            { model: "auto", permission: "workspace-write", maxAiCredits: manifest.maxAiCreditsPerSession },
            renderImplementationPrompt(spec), autoWorktree, join(taskRoot, `auto-logs-${attempt + 1}`),
          );
          const error = worker.status === "complete" ? undefined : worker.stderr || worker.output;
          if (worker.status !== "complete" && isTransientInfrastructureFailure(error) && attempt < manifest.infrastructureRetries) {
            infrastructureRetries += 1;
            continue;
          }
          const verification = worker.status === "complete" ? await runVerification(task.acceptance, autoWorktree, verificationOptions) : [];
          const post = worker.status === "complete" ? await runVerification(task.postCompletionChecks, autoWorktree, postCompletionOptions) : [];
          const patch = await capturePatch(autoWorktree, join(taskRoot, "auto.patch"));
          const accepted = worker.status === "complete" && verification.length > 0 && verification.every((item) => item.passed)
            && post.length === task.postCompletionChecks.length && post.every((item) => item.passed);
          return {
            status: accepted ? "accepted" : worker.status === "complete" ? "rejected" : isTransientInfrastructureFailure(error) ? "inconclusive" : "failed",
            wallClockMs: Date.now() - started, firstAttemptAcceptance: accepted && infrastructureRetries === 0,
            requestedModel: "auto", resolvedModels: worker.usage?.resolvedModel ? [worker.usage.resolvedModel] : [],
            ...totalUsage([worker.usage]), escalations: 0, retries: 0, defectsAfterCompletion: failedCount(post),
            humanInterventions: 0, modelCalls: worker.usage ? 1 : 0, infrastructureRetries, patchApplied: true,
            verification, postCompletionChecks: post, patchMetrics: patch.metrics,
            ...(worker.status === "complete" || !error ? {} : { error }),
          };
        }
        throw new Error("Auto retry loop exhausted unexpectedly.");
      };

      const runOrchestrator = async (): Promise<LaneMetrics> => {
        const started = Date.now();
        let infrastructureRetries = 0;
        for (let attempt = 0; attempt <= manifest.infrastructureRetries; attempt += 1) {
          const prepared = await prepareRun({
            repositoryPath: orchestratorWorktree,
            ...(task.risk ? { risk: task.risk } : {}),
            configPath: benchmarkConfigPath,
            spec,
            availableModels,
          });
          await grantRunApproval(prepared.record.id, "execute");
          const completed = await executeRun(prepared.record.id);
          if (completed.status === "failed" && isTransientInfrastructureFailure(completed.error) && attempt < manifest.infrastructureRetries) {
            infrastructureRetries += 1;
            continue;
          }
          const candidate = completed.candidates.find((item) => item.id === "primary");
          let patchApplied = completed.classification.category === "operation";
          let applyError: string | undefined;
          if (candidate?.patchPath) {
            try { const { applyPatch } = await import("./git.js"); await applyPatch(completed.repository, candidate.patchPath); patchApplied = true; }
            catch (error) { applyError = error instanceof Error ? error.message : String(error); }
          }
          const post = completed.status === "completed" && patchApplied ? await runVerification(task.postCompletionChecks, orchestratorWorktree, postCompletionOptions) : [];
          const usages = [completed.evidence?.usage, completed.advice?.usage];
          for (const item of completed.candidates) usages.push(item.worker.usage, item.reviewWorker?.usage, ...item.repairWorkers.map((worker) => worker.usage));
          const candidateAccepted = !!candidate && candidate.verification.length > 0 && candidate.verification.every((item) => item.passed) && (!candidate.reviewRequired || candidate.review?.verdict === "pass");
          const accepted = completed.status === "completed" && patchApplied && candidateAccepted
            && post.length === task.postCompletionChecks.length && post.every((item) => item.passed);
          const error = applyError ? `patch application failed: ${applyError}` : completed.status === "completed" ? undefined : completed.error ?? "run failed";
          return {
            status: accepted ? "accepted" : completed.status === "completed" ? "rejected" : isTransientInfrastructureFailure(error) ? "inconclusive" : "failed",
            wallClockMs: Date.now() - started, firstAttemptAcceptance: accepted && completed.retryCount === 0 && infrastructureRetries === 0,
            requestedModel: config.roles.implement.model,
            resolvedModels: [...new Set(usages.map((usage) => usage?.resolvedModel).filter((model): model is string => Boolean(model)))],
            ...totalUsage(usages), escalations: completed.escalationCount, retries: completed.retryCount,
            defectsAfterCompletion: failedCount(post), humanInterventions: 0, modelCalls: usages.filter(Boolean).length,
            infrastructureRetries, patchApplied, verification: candidate?.verification ?? [], postCompletionChecks: post,
            ...(candidate?.patchMetrics ? { patchMetrics: candidate.patchMetrics } : {}), ...(error ? { error } : {}),
          };
        }
        throw new Error("Orchestrator retry loop exhausted unexpectedly.");
      };

      let auto: LaneMetrics;
      let orchestrator: LaneMetrics;
      if (index % 2 === 0) { auto = await runAuto(); orchestrator = await runOrchestrator(); }
      else { orchestrator = await runOrchestrator(); auto = await runAuto(); }
      result.tasks.push({ name: `${task.name}#${task.repetition}`, auto, orchestrator });
      await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
    } finally {
      await removeWorktree(repository.root, autoWorktree);
      await removeWorktree(repository.root, orchestratorWorktree);
    }
  }
  return result;
}

const TRANSIENT_INFRASTRUCTURE = /ENOTFOUND|dns error|network fetch failed|could not be validated|Failed to get response from the AI model|ECONNRESET|ETIMEDOUT|service unavailable|rate limit/i;

function isTransientInfrastructureFailure(error: string | undefined): boolean {
  return Boolean(error && TRANSIENT_INFRASTRUCTURE.test(error));
}