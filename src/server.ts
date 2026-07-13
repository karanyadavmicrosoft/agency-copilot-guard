import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { discoverCapabilities } from "./capabilities.js";
import { classifyTask } from "./classification.js";
import { loadConfig } from "./config.js";
import { applyCandidate, executeRun, prepareRun, readCandidatePatch } from "./orchestrator.js";
import { planRoute } from "./routing.js";
import { loadRun, requestCancellation, resumeFailedRun } from "./state.js";

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function summarizeRun(record: Awaited<ReturnType<typeof loadRun>>) {
  return {
    id: record.id,
    status: record.status,
    risk: record.risk,
    preset: record.preset,
    classification: record.classification,
    repository: record.repository,
    plan: record.plan,
    error: record.error,
    approvalExpiresAt: record.approvalExpiresAt,
    cancelRequestedAt: record.cancelRequestedAt,
    escalationCount: record.escalationCount,
    retryCount: record.retryCount,
    operationResults: record.operationResults,
    operationVerification: record.operationVerification,
    evidence: record.evidence && { status: record.evidence.status, engine: record.evidence.engine, model: record.evidence.model, output: record.evidence.output, usage: record.evidence.usage },
    advice: record.advice && { status: record.advice.status, engine: record.advice.engine, model: record.advice.model, output: record.advice.output, usage: record.advice.usage },
    candidates: record.candidates.map((candidate) => ({
      id: candidate.id,
      role: candidate.role,
      patchSummary: candidate.patchSummary,
      patchMetrics: candidate.patchMetrics,
      reviewRequired: candidate.reviewRequired,
      escalationReasons: candidate.escalationReasons,
      repairs: candidate.repairWorkers.map((worker) => ({ status: worker.status, model: worker.model, usage: worker.usage })),
      worker: { status: candidate.worker.status, engine: candidate.worker.engine, model: candidate.worker.model, output: candidate.worker.output, usage: candidate.worker.usage },
      verification: candidate.verification,
      review: candidate.review,
      reviewWorker: candidate.reviewWorker && { status: candidate.reviewWorker.status, engine: candidate.reviewWorker.engine, model: candidate.reviewWorker.model, usage: candidate.reviewWorker.usage },
    })),
    selectedCandidateId: record.selectedCandidateId,
  };
}

export function createServer(cwd = process.cwd()): McpServer {
  const server = new McpServer({ name: "agency-orchestrator", version: "0.1.0" });

  server.registerTool("capabilities", { description: "Discover installed orchestration engines without invoking a model." }, async () => text(await discoverCapabilities()));

  server.registerTool(
    "plan_route",
    {
      description: "Classify a task deterministically and resolve its adaptive model route without launching workers.",
      inputSchema: {
        risk: z.enum(["tiny", "routine", "high", "critical"]).optional(),
        objective: z.string().min(1),
        files: z.array(z.string()).default([]),
        interfaces: z.array(z.string()).default([]),
        constraints: z.array(z.string()).default([]),
        verification: z.array(z.string()).default([]),
        operations: z.array(z.string()).default([]),
        configPath: z.string().optional(),
      },
    },
    async ({ risk, objective, files, interfaces, constraints, verification, operations, configPath }) => {
      const config = await loadConfig(cwd, configPath);
      const classification = classifyTask({ objective, files, interfaces, constraints, verification, operations }, risk);
      return text(planRoute(config, classification, verification));
    },
  );

  const taskSpecSchema = {
    objective: z.string().min(1),
    files: z.array(z.string()).default([]),
    interfaces: z.array(z.string()).default([]),
    constraints: z.array(z.string()).default([]),
    verification: z.array(z.string()).default([]),
    operations: z.array(z.string()).default([]),
  };

  server.registerTool(
    "prepare_run",
    {
      description: "Validate a clean Git repository and persist an exact model route and task specification. This does not invoke models or modify the repository.",
      inputSchema: {
        repositoryPath: z.string().min(1),
        risk: z.enum(["tiny", "routine", "high", "critical"]).optional(),
        configPath: z.string().optional(),
        ...taskSpecSchema,
      },
    },
    async ({ repositoryPath, risk, configPath, objective, files, interfaces, constraints, verification, operations }) => {
      const prepared = await prepareRun({
        repositoryPath,
        ...(risk ? { risk } : {}),
        ...(configPath ? { configPath } : {}),
        spec: { objective, files, interfaces, constraints, verification, operations },
      });
      return text({
        run: summarizeRun(prepared.record),
        approvalPhrase: prepared.approvalPhrase,
        next: "Show this plan and phrase to the user. Call execute_run only after the user explicitly supplies the exact phrase.",
      });
    },
  );

  server.registerTool(
    "execute_run",
    {
      description: "Execute a prepared orchestration run. Requires the exact user-supplied approval phrase. Produces isolated candidate patches but does not apply them.",
      inputSchema: { runId: z.string().uuid(), approvalPhrase: z.string().min(1) },
    },
    async ({ runId, approvalPhrase }) => text(summarizeRun(await executeRun(runId, approvalPhrase))),
  );

  server.registerTool(
    "inspect_run",
    { description: "Inspect a persisted run, including route, usage, verification, reviews, and candidate summaries.", inputSchema: { runId: z.string().uuid() } },
    async ({ runId }) => text(summarizeRun(await loadRun(runId))),
  );

  server.registerTool(
    "cancel_run",
    { description: "Request cancellation of an executing run. The run stops at the next deterministic lane boundary.", inputSchema: { runId: z.string().uuid() } },
    async ({ runId }) => text(summarizeRun(await requestCancellation(runId))),
  );

  server.registerTool(
    "resume_run",
    { description: "Reset a failed run for another attempt and issue a fresh expiring approval phrase. No model is invoked.", inputSchema: { runId: z.string().uuid() } },
    async ({ runId }) => {
      const current = await loadRun(runId);
      const resumed = await resumeFailedRun(runId, current.config.adaptive.approvalTtlMinutes);
      return text({ run: summarizeRun(resumed.record), approvalPhrase: resumed.approvalPhrase });
    },
  );

  server.registerTool(
    "get_candidate_patch",
    { description: "Read the exact patch for a completed candidate before selection.", inputSchema: { runId: z.string().uuid(), candidateId: z.string().min(1) } },
    async ({ runId, candidateId }) => ({ content: [{ type: "text", text: await readCandidatePatch(runId, candidateId) }] }),
  );

  server.registerTool(
    "apply_candidate",
    {
      description: "Apply one reviewed candidate patch to the unchanged clean target repository. Requires the exact approval phrase again.",
      inputSchema: {
        runId: z.string().uuid(),
        candidateId: z.string().min(1),
        approvalPhrase: z.string().min(1),
        allowUnverified: z.boolean().default(false),
      },
    },
    async ({ runId, candidateId, approvalPhrase, allowUnverified }) => text(summarizeRun(await applyCandidate(runId, candidateId, approvalPhrase, allowUnverified))),
  );

  return server;
}