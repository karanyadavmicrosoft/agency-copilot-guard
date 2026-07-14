import { describe, expect, it } from "vitest";
import { summarizeRunInsights } from "../src/insights.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { classifyTask } from "../src/classification.js";
import { planRoute } from "../src/routing.js";
import type { RunRecord } from "../src/types.js";

describe("run insights", () => {
  it("aggregates emitted model usage and verification evidence", () => {
    const classification = classifyTask({ objective: "change value", files: ["value.txt"], interfaces: [], constraints: [], verification: ["node check.mjs"] });
    const record: RunRecord = {
      id: "00000000-0000-4000-8000-000000000000", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:01:00.000Z",
      status: "completed", repository: { root: "repo", head: "abc", branch: "main" }, risk: classification.risk,
      preset: "guarded-auto", classification, spec: { objective: "change value", files: ["value.txt"], interfaces: [], constraints: [], verification: ["node check.mjs"] },
      config: DEFAULT_CONFIG, plan: planRoute(DEFAULT_CONFIG, classification), candidates: [{
        id: "primary", role: "implement", patchPath: "patch", patchSummary: "value.txt", patchMetrics: { filesChanged: 1, linesAdded: 1, linesDeleted: 1, changedFiles: ["value.txt"] },
        worker: { status: "complete", engine: "copilot", model: "auto", exitCode: 0, output: "ok", stderr: "", command: [], usage: { resolvedModel: "gpt-5.3-codex", inputTokens: 100, outputTokens: 25, totalNanoAiu: 50 } },
        verification: [{ command: "node check.mjs", exitCode: 0, stdout: "", stderr: "", passed: true, durationMs: 10 }], reviewRequired: false,
        escalationReasons: [], repairWorkers: [], guards: { revertedOutOfScopeFiles: [], hygieneIssuesBefore: [], hygieneFixedFiles: [], hygieneIssuesAfter: [] },
      }], escalationCount: 0, retryCount: 0,
    };

    expect(summarizeRunInsights(record)).toMatchObject({
      modelCalls: 1, inputTokens: 100, outputTokens: 25, nanoAiu: 50,
      requestedModels: ["auto"], resolvedModels: ["gpt-5.3-codex"], verificationPassed: 1, changedFiles: ["value.txt"],
    });
  });
});