import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { runWorker } from "./adapters.js";
import { loadConfig } from "./config.js";
import { capturePatch, createWorktree, inspectRepository, removeWorktree } from "./git.js";
import { executeRun, prepareRun } from "./orchestrator.js";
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
  tasks: z.array(taskSchema).min(1),
});

export type BenchmarkManifest = z.infer<typeof manifestSchema>;

interface LaneMetrics {
  status: "accepted" | "rejected" | "failed";
  wallClockMs: number;
  firstAttemptAcceptance: boolean;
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
  patchApplied: boolean;
  verification: VerificationResult[];
  postCompletionChecks: VerificationResult[];
  patchMetrics?: { filesChanged: number; linesAdded: number; linesDeleted: number };
  error?: string;
}

export interface BenchmarkResult {
  version: 1;
  createdAt: string;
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

function renderTask(spec: TaskSpec): string {
  return [
    "Implement this task completely in the current isolated Git worktree. Do not commit.",
    `OBJECTIVE\n${spec.objective}`,
    `FILES\n${spec.files.map((item) => `- ${item}`).join("\n") || "- Determine from the objective"}`,
    `INTERFACES\n${spec.interfaces.map((item) => `- ${item}`).join("\n") || "- None"}`,
    `CONSTRAINTS\n${spec.constraints.map((item) => `- ${item}`).join("\n") || "- Preserve unrelated behavior"}`,
    `ACCEPTANCE\n${spec.verification.map((item) => `- ${item}`).join("\n")}`,
  ].join("\n\n");
}

export async function loadBenchmarkManifest(path: string): Promise<BenchmarkManifest> {
  return manifestSchema.parse(parse(await readFile(resolve(path), "utf8")));
}

export async function runBenchmark(manifest: BenchmarkManifest, outputPath: string): Promise<BenchmarkResult> {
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
  await writeFile(benchmarkConfigPath, stringify(benchmarkConfig), "utf8");
  const result: BenchmarkResult = {
    version: 1,
    createdAt: new Date().toISOString(),
    repository,
    maxAiCreditsPerSession: manifest.maxAiCreditsPerSession,
    tasks: [],
    notes: [
      "Both lanes start from the same Git commit and receive the same task specification and acceptance commands.",
      "AI credits, nano-AIU, premium requests, and tokens are reported only when Agency Copilot emits them; units are not converted.",
      "Defects after completion are failures in postCompletionChecks, which are withheld from both implementation prompts.",
      "Human interventions count is zero because benchmark lanes run non-interactively with ask_user disabled.",
      "The manifest supplies a finished task specification, so this benchmark measures execution lanes and excludes the interactive architect session used to create that specification.",
    ],
  };

  for (let index = 0; index < manifest.tasks.length; index += 1) {
    const task = manifest.tasks[index]!;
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

      const autoStarted = Date.now();
      const autoWorker = await runWorker(
        { model: "auto", permission: "workspace-write", maxAiCredits: manifest.maxAiCreditsPerSession },
        renderTask(spec), autoWorktree, join(taskRoot, "auto-logs"),
      );
      const autoVerification = autoWorker.status === "complete" ? await runVerification(task.acceptance, autoWorktree, verificationOptions) : [];
      const autoPost = autoWorker.status === "complete" ? await runVerification(task.postCompletionChecks, autoWorktree, verificationOptions) : [];
      const autoPatch = await capturePatch(autoWorktree, join(taskRoot, "auto.patch"));
      const autoAccepted = autoWorker.status === "complete" && autoVerification.length > 0 && autoVerification.every((item) => item.passed);
      const auto: LaneMetrics = {
        status: autoAccepted ? "accepted" : autoWorker.status === "complete" ? "rejected" : "failed",
        wallClockMs: Date.now() - autoStarted,
        firstAttemptAcceptance: autoAccepted,
        ...totalUsage([autoWorker.usage]),
        escalations: 0,
        retries: 0,
        defectsAfterCompletion: failedCount(autoPost),
        humanInterventions: 0,
        modelCalls: 1,
        patchApplied: true,
        verification: autoVerification,
        postCompletionChecks: autoPost,
        patchMetrics: autoPatch.metrics,
        ...(autoWorker.status === "complete" ? {} : { error: autoWorker.stderr }),
      };

      const orchestratorStarted = Date.now();
      const prepared = await prepareRun({
        repositoryPath: orchestratorWorktree,
        ...(task.risk ? { risk: task.risk } : {}),
        configPath: benchmarkConfigPath,
        spec,
      });
      const completed = await executeRun(prepared.record.id, prepared.approvalPhrase);
      const candidate = completed.candidates.find((item) => item.id === "primary");
      let patchApplied = completed.classification.category === "operation";
      let applyError: string | undefined;
      if (candidate?.patchPath) {
        try {
          const { applyPatch } = await import("./git.js");
          await applyPatch(completed.repository, candidate.patchPath);
          patchApplied = true;
        } catch (error) {
          applyError = error instanceof Error ? error.message : String(error);
        }
      }
      const orchestratorPost = completed.status === "completed" && patchApplied
        ? await runVerification(task.postCompletionChecks, orchestratorWorktree, verificationOptions)
        : [];
      const usages = [completed.evidence?.usage, completed.advice?.usage];
      for (const item of completed.candidates) {
        usages.push(item.worker.usage, item.reviewWorker?.usage, ...item.repairWorkers.map((worker) => worker.usage));
      }
      const operationAccepted = completed.classification.category === "operation"
        && (completed.operationResults?.length ?? 0) > 0
        && completed.operationResults!.every((item) => item.passed)
        && (completed.operationVerification?.length ?? 0) > 0
        && completed.operationVerification!.every((item) => item.passed);
      const candidateAccepted = !!candidate
        && candidate.verification.length > 0
        && candidate.verification.every((item) => item.passed)
        && (!candidate.reviewRequired || candidate.review?.verdict === "pass");
      const accepted = completed.status === "completed" && patchApplied && (operationAccepted || candidateAccepted);
      const modelCalls = usages.filter(Boolean).length;
      const orchestrator: LaneMetrics = {
        status: accepted ? "accepted" : completed.status === "completed" ? "rejected" : "failed",
        wallClockMs: Date.now() - orchestratorStarted,
        firstAttemptAcceptance: accepted && completed.retryCount === 0,
        ...totalUsage(usages),
        escalations: completed.escalationCount,
        retries: completed.retryCount,
        defectsAfterCompletion: failedCount(orchestratorPost),
        humanInterventions: 0,
        modelCalls,
        patchApplied,
        verification: candidate?.verification ?? completed.operationVerification ?? [],
        postCompletionChecks: orchestratorPost,
        ...(candidate?.patchMetrics ? { patchMetrics: candidate.patchMetrics } : {}),
        ...(applyError ? { error: `patch application failed: ${applyError}` } : completed.status === "completed" ? {} : { error: completed.error ?? "run failed" }),
      };
      result.tasks.push({ name: task.name, auto, orchestrator });
      await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
    } finally {
      await removeWorktree(repository.root, autoWorktree);
      await removeWorktree(repository.root, orchestratorWorktree);
    }
  }
  return result;
}