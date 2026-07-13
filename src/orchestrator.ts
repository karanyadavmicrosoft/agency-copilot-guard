import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { runWorker } from "./adapters.js";
import { loadConfig } from "./config.js";
import { applyPatch, candidateWorktreePath, capturePatch, createWorktree, inspectRepository, removeWorktree } from "./git.js";
import { planRoute } from "./routing.js";
import { approvalMatches, createRunIdentity, loadRun, runDirectory, saveRun, stateRoot } from "./state.js";
import type { CandidateRecord, ReviewVerdict, Risk, RunRecord, TaskSpec, WorkerResult } from "./types.js";
import { runVerification } from "./verification.js";

function renderSpec(spec: TaskSpec): string {
  return [
    `OBJECTIVE\n${spec.objective}`,
    `FILES\n${spec.files.map((item) => `- ${item}`).join("\n") || "- Determine from the objective"}`,
    `INTERFACES\n${spec.interfaces.map((item) => `- ${item}`).join("\n") || "- None specified"}`,
    `CONSTRAINTS\n${spec.constraints.map((item) => `- ${item}`).join("\n") || "- Preserve existing behavior outside the objective"}`,
    `VERIFICATION\n${spec.verification.map((item) => `- ${item}`).join("\n") || "- No command configured"}`,
  ].join("\n\n");
}

function bounded(value: string, maximum = 30_000): string {
  return value.length <= maximum ? value : `${value.slice(0, maximum)}\n[truncated]`;
}

function parseReview(worker: WorkerResult): ReviewVerdict | undefined {
  const match = worker.output.match(/\{[\s\S]*\}/);
  if (!match) return undefined;
  try {
    const value = JSON.parse(match[0]) as Partial<ReviewVerdict>;
    if ((value.verdict !== "pass" && value.verdict !== "fail") || typeof value.summary !== "string" || !Array.isArray(value.findings)) return undefined;
    return { verdict: value.verdict, summary: value.summary, findings: value.findings.map(String) };
  } catch {
    return undefined;
  }
}

export async function prepareRun(input: {
  repositoryPath: string;
  risk: Risk;
  spec: TaskSpec;
  configPath?: string;
}): Promise<{ record: RunRecord; approvalPhrase: string }> {
  const repository = await inspectRepository(input.repositoryPath);
  const config = await loadConfig(repository.root, input.configPath);
  const verification = input.spec.verification.length > 0 ? input.spec.verification : config.verification;
  const spec = { ...input.spec, verification };
  const identity = createRunIdentity();
  const now = new Date().toISOString();
  const record: RunRecord = {
    id: identity.id,
    createdAt: now,
    updatedAt: now,
    status: "prepared",
    repository,
    risk: input.risk,
    spec,
    config,
    plan: planRoute(config, input.risk),
    approvalHash: identity.approvalHash,
    candidates: [],
  };
  await saveRun(record);
  return { record, approvalPhrase: identity.approvalPhrase };
}

async function runReadOnlyRole(record: RunRecord, roleName: "explore" | "advisor", context = ""): Promise<WorkerResult> {
  const role = record.config.roles[roleName];
  const prompt = roleName === "explore"
    ? `Read the repository and return concise factual evidence needed to implement this specification. Do not modify files.\n\n${renderSpec(record.spec)}`
    : `Give one decisive read-only architecture verdict for this specification. Name the controlling risk. Do not modify files.\n\n${renderSpec(record.spec)}\n\nEVIDENCE\n${bounded(context)}`;
  const logs = join(runDirectory(record.id), roleName);
  await mkdir(logs, { recursive: true });
  return runWorker(role, prompt, record.repository.root, logs);
}

async function runCandidate(record: RunRecord, roleName: "implement" | "implementAlt", worktree: string): Promise<CandidateRecord> {
  const candidateId = roleName === "implement" ? "primary" : "alternate";
  const candidateDirectory = join(runDirectory(record.id), "candidates", candidateId);
  await mkdir(candidateDirectory, { recursive: true });
  try {
    const context = [record.evidence?.output, record.advice?.output].filter(Boolean).join("\n\n");
    const prompt = [
      "Implement the specification completely in this isolated Git worktree.",
      "Do not commit. Do not modify paths outside this worktree. Run verification if tools permit, but the orchestrator will rerun it independently.",
      renderSpec(record.spec),
      `CONTEXT\n${bounded(context)}`,
    ].join("\n\n");
    const worker = await runWorker(record.config.roles[roleName], prompt, worktree, join(candidateDirectory, "worker"));
    const verification = worker.status === "complete" ? await runVerification(record.spec.verification, worktree) : [];
    const patchPath = join(candidateDirectory, "candidate.patch");
    const captured = await capturePatch(worktree, patchPath);
    if (!captured.patch.trim()) throw new Error(`${candidateId} produced no changes.`);

    const reviewPrompt = [
      "Review the staged implementation in this worktree against the specification. Do not modify files.",
      "Return only JSON: {\"verdict\":\"pass|fail\",\"summary\":\"...\",\"findings\":[\"...\"]}.",
      "Use fail for any correctness defect, missing required behavior, or missing risk-appropriate test.",
      renderSpec(record.spec),
      `DETERMINISTIC VERIFICATION\n${JSON.stringify(verification)}`,
      `PATCH SUMMARY\n${captured.summary}`,
      `PATCH\n${bounded(captured.patch, 100_000)}`,
    ].join("\n\n");
    const reviewWorker = await runWorker(record.config.roles.review, reviewPrompt, worktree, join(candidateDirectory, "review"));
    return {
      id: candidateId,
      role: roleName,
      patchPath,
      patchSummary: captured.summary,
      worker,
      verification,
      reviewWorker,
      review: parseReview(reviewWorker),
    };
  } finally {
    await removeWorktree(record.repository.root, worktree);
  }
}

export async function executeRun(id: string, approvalPhrase: string): Promise<RunRecord> {
  const record = await loadRun(id);
  if (record.status !== "prepared") throw new Error(`Run ${id} is ${record.status}, not prepared.`);
  if (!approvalMatches(record, approvalPhrase)) throw new Error("Approval phrase does not match this run.");
  const currentRepository = await inspectRepository(record.repository.root);
  if (currentRepository.head !== record.repository.head) throw new Error("Repository HEAD changed since preparation; prepare a new run.");
  record.status = "executing";
  await saveRun(record);
  try {
    record.evidence = await runReadOnlyRole(record, "explore");
    if (record.evidence.status !== "complete") throw new Error(`Explore lane ${record.evidence.status}: ${record.evidence.stderr}`);
    if (record.risk !== "routine") {
      record.advice = await runReadOnlyRole(record, "advisor", record.evidence.output);
      if (record.advice.status !== "complete") throw new Error(`Advisor lane ${record.advice.status}: ${record.advice.stderr}`);
    }
    const roles: Array<"implement" | "implementAlt"> = record.risk === "critical" ? ["implement", "implementAlt"] : ["implement"];
    const worktrees = new Map<"implement" | "implementAlt", string>();
    for (const role of roles) {
      const candidateId = role === "implement" ? "primary" : "alternate";
      const worktree = candidateWorktreePath(stateRoot(), record.id, candidateId);
      await createWorktree(record.repository, worktree);
      worktrees.set(role, worktree);
    }
    record.candidates = await Promise.all(roles.map((role) => runCandidate(record, role, worktrees.get(role)!)));
    record.status = "completed";
    await saveRun(record);
    return record;
  } catch (error) {
    record.status = "failed";
    record.error = error instanceof Error ? error.message : String(error);
    await saveRun(record);
    return record;
  }
}

export async function applyCandidate(id: string, candidateId: string, approvalPhrase: string, allowUnverified = false): Promise<RunRecord> {
  const record = await loadRun(id);
  if (record.status !== "completed") throw new Error(`Run ${id} is ${record.status}, not completed.`);
  if (!approvalMatches(record, approvalPhrase)) throw new Error("Approval phrase does not match this run.");
  const candidate = record.candidates.find((item) => item.id === candidateId);
  if (!candidate) throw new Error(`Candidate ${candidateId} does not exist.`);
  if (candidate.worker.status !== "complete") throw new Error("Candidate worker did not complete successfully.");
  if (!candidate.review || candidate.review.verdict !== "pass") throw new Error("Candidate did not receive a parseable passing independent review.");
  if (!allowUnverified && candidate.verification.length === 0) throw new Error("No deterministic verification was configured. Set allowUnverified only after explicit user review.");
  if (candidate.verification.some((result) => !result.passed)) throw new Error("Candidate has failing deterministic verification.");
  await applyPatch(record.repository, candidate.patchPath);
  record.status = "applied";
  record.selectedCandidateId = candidateId;
  await saveRun(record);
  return record;
}

export async function readCandidatePatch(id: string, candidateId: string): Promise<string> {
  const record = await loadRun(id);
  const candidate = record.candidates.find((item) => item.id === candidateId);
  if (!candidate) throw new Error(`Candidate ${candidateId} does not exist.`);
  return readFile(candidate.patchPath, "utf8");
}