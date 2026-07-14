import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { acquireRunLock, consumeRunApproval, createRunIdentity, grantRunApproval, loadRun, saveRun } from "../src/state.js";
import type { RunRecord } from "../src/types.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { classifyTask } from "../src/classification.js";
import { planRoute } from "../src/routing.js";

describe("run state", () => {
  const roots: string[] = [];

  afterEach(async () => {
    delete process.env.AGENCY_ORCHESTRATOR_HOME;
    await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });

  it("rejects concurrent execution locks", async () => {
    const root = await mkdtemp(join(tmpdir(), "agency-orchestrator-state-test-"));
    roots.push(root);
    process.env.AGENCY_ORCHESTRATOR_HOME = root;
    const identity = createRunIdentity();
    const classification = classifyTask({ objective: "test", files: [], interfaces: [], constraints: [], verification: [] });
    const record: RunRecord = {
      id: identity.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), status: "prepared",
      repository: { root: "C:\\repo", head: "abc", branch: "main" }, risk: classification.risk,
      preset: DEFAULT_CONFIG.preset, classification,
      spec: { objective: "test", files: [], interfaces: [], constraints: [], verification: [] },
      config: DEFAULT_CONFIG, plan: planRoute(DEFAULT_CONFIG, classification),
      candidates: [], escalationCount: 0, retryCount: 0,
    };
    await saveRun(record);
    const release = await acquireRunLock(record.id, 60);
    await expect(acquireRunLock(record.id, 60)).rejects.toThrow("already active");
    await release();
  });

  it("persists and consumes signed action-specific approvals once", async () => {
    const root = await mkdtemp(join(tmpdir(), "agency-orchestrator-state-test-"));
    roots.push(root);
    process.env.AGENCY_ORCHESTRATOR_HOME = root;
    const identity = createRunIdentity();
    const now = new Date().toISOString();
    const classification = classifyTask({ objective: "test", files: [], interfaces: [], constraints: [], verification: [] });
    const record: RunRecord = {
      id: identity.id,
      createdAt: now,
      updatedAt: now,
      status: "prepared",
      repository: { root: "C:\\repo", head: "abc", branch: "main" },
      risk: classification.risk,
      preset: DEFAULT_CONFIG.preset,
      classification,
      spec: { objective: "test", files: [], interfaces: [], constraints: [], verification: [] },
      config: DEFAULT_CONFIG,
      plan: planRoute(DEFAULT_CONFIG, classification),
      candidates: [],
      escalationCount: 0,
      retryCount: 0,
    };

    await saveRun(record);
    const loaded = await loadRun(record.id);
    expect(loaded.id).toBe(record.id);
    await expect(consumeRunApproval(record.id, "execute")).rejects.toThrow("not approved");
    await grantRunApproval(record.id, "execute");
    await expect(consumeRunApproval(record.id, "execute")).resolves.toEqual({ allowUnverified: false });
    await expect(consumeRunApproval(record.id, "execute")).rejects.toThrow("not approved");
  });
});