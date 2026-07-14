import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runBenchmark } from "../src/benchmark.js";
import { runProcess } from "../src/process.js";

describe("benchmark", () => {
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

  it("compares Auto and adaptive orchestration from the same commit and checks", async () => {
    process.env.AGENCY_ORCHESTRATOR_AVAILABLE_MODELS = "claude-opus-4.8,gpt-5-mini,gpt-5.3-codex,gemini-3.1-pro-preview,gpt-5.6-sol,claude-sonnet-4.6";
    const repository = await mkdtemp(join(tmpdir(), "agency-benchmark-repo-"));
    const state = await mkdtemp(join(tmpdir(), "agency-benchmark-state-"));
    const bin = await mkdtemp(join(tmpdir(), "agency-benchmark-bin-"));
    const output = join(state, "result.json");
    roots.push(repository, state, bin);
    process.env.AGENCY_ORCHESTRATOR_HOME = join(state, "orchestrator-state");
    process.env.AGENCY_GUARD_USER_HOME = state;
    const fake = join(bin, "fake-agency.mjs");
    await writeFile(fake, `
import { mkdirSync, writeFileSync } from "node:fs"; import { join } from "node:path";
const args=process.argv.slice(2); const value=(flag)=>args[args.indexOf(flag)+1]; const log=value("--log-dir");
if(log){const s=join(log,"session_fake");mkdirSync(s,{recursive:true});writeFileSync(join(s,"events.jsonl"),JSON.stringify({type:"session.shutdown",data:{totalAiCredits:1,totalNanoAiu:10,totalPremiumRequests:0,totalApiDurationMs:5,tokenDetails:{input:{tokenCount:5},output:{tokenCount:2}}}})+"\\n");}
const prompt=value("--prompt")??""; if(prompt.includes("Implement this task")||prompt.includes("Implement the specification")){writeFileSync(join(process.cwd(),"value.txt"),"new\\n");console.log("implemented");}else{console.log("evidence");}
`);
    if (process.platform === "win32") await writeFile(join(bin, "agency.cmd"), `@ECHO OFF\r\n"${process.execPath}" "${fake}" %*\r\n`);
    else { const launcher=join(bin,"agency"); await writeFile(launcher, `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`); await chmod(launcher,0o755); }
    process.env.PATH = `${bin}${delimiter}${originalPath ?? ""}`;
    await runProcess({ executable: "git", args: ["init", "-b", "main"], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["config", "user.email", "test@example.invalid"], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["config", "user.name", "Test"], cwd: repository, timeoutMs: 10_000 });
    await writeFile(join(repository, "value.txt"), "old\n");
    await writeFile(join(repository, "check.mjs"), `import{readFileSync}from"node:fs";if(readFileSync("value.txt","utf8").trim()!=="new")process.exit(1);\n`);
    await runProcess({ executable: "git", args: ["add", "."], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["commit", "-m", "fixture"], cwd: repository, timeoutMs: 10_000 });
    const result = await runBenchmark({
      version: 1, repositoryPath: repository, maxAiCreditsPerSession: 30, infrastructureRetries: 0, repetitions: 1,
      tasks: [{ name: "change-value", objective: "Change value", files: ["value.txt"], interfaces: [], constraints: [], acceptance: ["node check.mjs"], postCompletionChecks: ["node check.mjs"] }],
    }, output);
    expect(result.tasks[0]?.auto).toMatchObject({ status: "accepted", requestedModel: "auto", modelCalls: 1, aiCredits: 1, humanInterventions: 0 });
    expect(result.tasks[0]?.orchestrator).toMatchObject({ status: "accepted", requestedModel: "auto", modelCalls: 1, aiCredits: 1, escalations: 0 });
    expect(JSON.parse(await readFile(output, "utf8")).repository.head).toBe(result.repository.head);
    const resumed = await runBenchmark({
      version: 1, repositoryPath: repository, maxAiCreditsPerSession: 30, infrastructureRetries: 0, repetitions: 1,
      tasks: [{ name: "change-value", objective: "Change value", files: ["value.txt"], interfaces: [], constraints: [], acceptance: ["node check.mjs"], postCompletionChecks: ["node check.mjs"] }],
    }, output);
    expect(resumed.tasks).toEqual(result.tasks);
    expect(resumed.createdAt).toBe(result.createdAt);
    await expect(runBenchmark({
      version: 1, repositoryPath: repository, maxAiCreditsPerSession: 30, infrastructureRetries: 0, repetitions: 1,
      tasks: [{ name: "change-value", objective: "A changed objective", files: ["value.txt"], interfaces: [], constraints: [], acceptance: ["node check.mjs"], postCompletionChecks: ["node check.mjs"] }],
    }, output)).rejects.toThrow("manifest or effective configuration does not match");
  }, 20_000);
});