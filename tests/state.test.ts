import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { approvalMatches, createRunIdentity, loadRun, saveRun } from "../src/state.js";
import type { RunRecord } from "../src/types.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { planRoute } from "../src/routing.js";

describe("run state", () => {
  const roots: string[] = [];

  afterEach(async () => {
    delete process.env.AGENCY_ORCHESTRATOR_HOME;
    await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });

  it("persists records and requires the exact approval phrase", async () => {
    const root = await mkdtemp(join(tmpdir(), "agency-orchestrator-state-test-"));
    roots.push(root);
    process.env.AGENCY_ORCHESTRATOR_HOME = root;
    const identity = createRunIdentity();
    const now = new Date().toISOString();
    const record: RunRecord = {
      id: identity.id,
      createdAt: now,
      updatedAt: now,
      status: "prepared",
      repository: { root: "C:\\repo", head: "abc", branch: "main" },
      risk: "routine",
      spec: { objective: "test", files: [], interfaces: [], constraints: [], verification: [] },
      config: DEFAULT_CONFIG,
      plan: planRoute(DEFAULT_CONFIG, "routine"),
      approvalHash: identity.approvalHash,
      candidates: [],
    };

    await saveRun(record);
    const loaded = await loadRun(record.id);
    expect(approvalMatches(loaded, identity.approvalPhrase)).toBe(true);
    expect(approvalMatches(loaded, `APPROVE ${record.id}-wrong`)).toBe(false);
  });
});