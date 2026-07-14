import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyCandidate, executeRun, prepareRun } from "../src/orchestrator.js";
import { runProcess } from "../src/process.js";
import { grantRunApproval } from "../src/state.js";

describe("orchestration workflow", () => {
  const roots: string[] = [];
  const originalPath = process.env.PATH;
  const originalModels = process.env.AGENCY_ORCHESTRATOR_AVAILABLE_MODELS;

  afterEach(async () => {
    process.env.PATH = originalPath;
    process.env.AGENCY_ORCHESTRATOR_AVAILABLE_MODELS = originalModels;
    delete process.env.AGENCY_ORCHESTRATOR_HOME;
    delete process.env.AGENCY_GUARD_USER_HOME;
    await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });

  it("prepares, approves, isolates, verifies, reviews, and applies an Agency Copilot candidate", async () => {
    process.env.AGENCY_ORCHESTRATOR_AVAILABLE_MODELS = "claude-opus-4.8,gpt-5-mini,gpt-5.3-codex,gemini-3.1-pro-preview,gpt-5.6-sol,claude-sonnet-4.6";
    const repository = await mkdtemp(join(tmpdir(), "agency-orchestrator-e2e-repo-"));
    const state = await mkdtemp(join(tmpdir(), "agency-orchestrator-e2e-state-"));
    const bin = await mkdtemp(join(tmpdir(), "agency-orchestrator-e2e-bin-"));
    roots.push(repository, state, bin);
    process.env.AGENCY_ORCHESTRATOR_HOME = state;
    process.env.AGENCY_GUARD_USER_HOME = state;

    const fakeAgency = join(bin, "fake-agency.mjs");
    await writeFile(fakeAgency, `
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const value = (flag) => args[args.indexOf(flag) + 1];
const prompt = value("--prompt") ?? "";
const logRoot = value("--log-dir");
if (logRoot) {
  const session = join(logRoot, "session_fake");
  mkdirSync(session, { recursive: true });
  writeFileSync(join(session, "events.jsonl"), JSON.stringify({
    type: "session.shutdown",
    data: { totalNanoAiu: 10, totalPremiumRequests: 0, totalApiDurationMs: 5,
      tokenDetails: { input: { tokenCount: 5 }, output: { tokenCount: 2 } } }
  }) + "\\n");
}
if (prompt.includes("Implement this task")) {
  writeFileSync(join(process.cwd(), "value.txt"), "new\\n");
  console.log("implemented");
} else if (prompt.includes("Review the staged implementation")) {
  console.log(JSON.stringify({ verdict: "pass", summary: "matches specification", findings: [] }));
} else {
  console.log("value.txt controls the fixture behavior");
}
`, "utf8");

    if (process.platform === "win32") {
      await writeFile(join(bin, "agency.cmd"), `@ECHO OFF\r\n"${process.execPath}" "${fakeAgency}" %*\r\n`, "utf8");
    } else {
      const launcher = join(bin, "agency");
      await writeFile(launcher, `#!/bin/sh\nexec "${process.execPath}" "${fakeAgency}" "$@"\n`, "utf8");
      await chmod(launcher, 0o755);
    }
    process.env.PATH = `${bin}${delimiter}${originalPath ?? ""}`;

    await runProcess({ executable: "git", args: ["init", "-b", "main"], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["config", "user.email", "test@example.invalid"], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["config", "user.name", "Test"], cwd: repository, timeoutMs: 10_000 });
    await writeFile(join(repository, "value.txt"), "old\n");
    await writeFile(join(repository, "check.mjs"), `import { readFileSync } from "node:fs";\nif (readFileSync("value.txt", "utf8").trim() !== "new") process.exit(1);\n`);
    await runProcess({ executable: "git", args: ["add", "."], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["commit", "-m", "fixture"], cwd: repository, timeoutMs: 10_000 });

    const prepared = await prepareRun({
      repositoryPath: repository,
      risk: "routine",
      spec: {
        objective: "Change value.txt from old to new",
        files: ["value.txt"],
        interfaces: [],
        constraints: ["Do not modify check.mjs"],
        verification: ["node check.mjs"],
      },
    });
    await grantRunApproval(prepared.record.id, "execute");
    const completed = await executeRun(prepared.record.id);

    expect(completed.error).toBeUndefined();
    expect(completed.status).toBe("completed");
    expect(completed.candidates).toHaveLength(1);
    expect(completed.candidates[0]?.id).toBe("primary");
    expect(completed.candidates[0]?.worker).toMatchObject({ status: "complete", engine: "copilot" });
    expect(completed.candidates[0]?.worker.command).toContain("--disable-mcp-server");
    expect(completed.candidates[0]?.verification[0]?.passed).toBe(true);
    expect(completed.candidates[0]?.reviewRequired).toBe(false);
    expect(completed.candidates[0]?.review).toBeUndefined();
    expect(completed.evidence).toBeUndefined();
    expect(completed.escalationCount).toBe(0);
    expect(completed.candidates[0]?.worker.usage?.totalNanoAiu).toBe(10);
    expect((await readFile(join(repository, "value.txt"), "utf8")).trim()).toBe("old");

    await grantRunApproval(prepared.record.id, "apply", "primary");
    const applied = await applyCandidate(prepared.record.id, "primary");
    expect(applied.status).toBe("applied");
    expect((await readFile(join(repository, "value.txt"), "utf8")).trim()).toBe("new");
  }, 20_000);

  it("executes exact approved repository operations without a model and blocks destructive flags", async () => {
    process.env.AGENCY_ORCHESTRATOR_AVAILABLE_MODELS = "claude-opus-4.8";
    const repository = await mkdtemp(join(tmpdir(), "agency-orchestrator-operation-repo-"));
    const state = await mkdtemp(join(tmpdir(), "agency-orchestrator-operation-state-"));
    roots.push(repository, state);
    process.env.AGENCY_ORCHESTRATOR_HOME = state;
    process.env.AGENCY_GUARD_USER_HOME = state;
    await runProcess({ executable: "git", args: ["init", "-b", "main"], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["config", "user.email", "test@example.invalid"], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["config", "user.name", "Test"], cwd: repository, timeoutMs: 10_000 });
    await writeFile(join(repository, "README.md"), "fixture\n");
    await runProcess({ executable: "git", args: ["add", "."], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["commit", "-m", "fixture"], cwd: repository, timeoutMs: 10_000 });

    const prepared = await prepareRun({
      repositoryPath: repository,
      spec: { objective: "Run git status", files: [], interfaces: [], constraints: [], operations: ["git status --short"], verification: ["git status --short"] },
    });
    await grantRunApproval(prepared.record.id, "execute");
    const completed = await executeRun(prepared.record.id);
    expect(completed).toMatchObject({ status: "completed", escalationCount: 0, retryCount: 0 });
    expect(completed.operationResults).toHaveLength(1);
    expect(completed.candidates).toHaveLength(0);

    const destructive = await prepareRun({
      repositoryPath: repository,
      spec: { objective: "Force push", files: [], interfaces: [], constraints: [], operations: ["git push --force"], verification: ["git status --short"] },
    });
    await grantRunApproval(destructive.record.id, "execute");
    const blocked = await executeRun(destructive.record.id);
    expect(blocked.status).toBe("failed");
    expect(blocked.error).toContain("not allowlisted");
  });
});