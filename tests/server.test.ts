import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";
import { runProcess } from "../src/process.js";

describe("MCP server", () => {
  const closeables: Array<{ close(): Promise<void> }> = [];
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(closeables.splice(0).map((item) => item.close()));
    delete process.env.AGENCY_ORCHESTRATOR_HOME;
    delete process.env.AGENCY_GUARD_USER_HOME;
    delete process.env.AGENCY_ORCHESTRATOR_AVAILABLE_MODELS;
    await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });

  it("lists and invokes routing tools over MCP", async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createServer(process.cwd());
    const client = new Client({ name: "agency-orchestrator-test", version: "0.1.0" });
    closeables.push(client, server);

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toEqual([
      "capabilities", "plan_route", "prepare_run", "execute_run", "inspect_run", "cancel_run", "resume_run", "get_candidate_patch", "apply_candidate", "insights",
    ]);

    const result = await client.callTool({
      name: "plan_route",
      arguments: { objective: "Fix a typo in README", files: ["README.md"], verification: ["git diff --check"] },
    });
    const content = result.content as Array<{ type: string; text?: string }>;
    const firstContent = content[0];
    expect(firstContent?.type).toBe("text");
    if (firstContent?.type !== "text" || firstContent.text === undefined) throw new Error("Expected text tool result");
    expect(JSON.parse(firstContent.text).steps[0].role).toBe("mechanical");
  });

  it("prepares a run without exposing execution authorization over MCP", async () => {
    process.env.AGENCY_ORCHESTRATOR_AVAILABLE_MODELS = "claude-opus-4.8,gpt-5-mini,gpt-5.3-codex,gemini-3.1-pro-preview,gpt-5.6-sol,claude-sonnet-4.6";
    const repository = await mkdtemp(join(tmpdir(), "agency-orchestrator-server-repo-"));
    const state = await mkdtemp(join(tmpdir(), "agency-orchestrator-server-state-"));
    roots.push(repository, state);
    process.env.AGENCY_ORCHESTRATOR_HOME = state;
    process.env.AGENCY_GUARD_USER_HOME = state;
    await runProcess({ executable: "git", args: ["init", "-b", "main"], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["config", "user.email", "test@example.invalid"], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["config", "user.name", "Test"], cwd: repository, timeoutMs: 10_000 });
    await writeFile(join(repository, "README.md"), "fixture\n");
    await runProcess({ executable: "git", args: ["add", "."], cwd: repository, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["commit", "-m", "fixture"], cwd: repository, timeoutMs: 10_000 });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createServer(repository);
    const client = new Client({ name: "agency-orchestrator-test", version: "0.1.0" });
    closeables.push(client, server);
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const result = await client.callTool({
      name: "prepare_run",
      arguments: {
        repositoryPath: repository,
        objective: "Add a greeting",
        files: ["README.md"],
        interfaces: [],
        constraints: [],
        verification: ["git diff --check"],
      },
    });
    const content = result.content as Array<{ type: string; text?: string }>;
    const parsed = JSON.parse(content[0]?.text ?? "null");
    expect(parsed.run.status).toBe("prepared");
    expect(parsed.approvalPhrase).toBeUndefined();
    expect(parsed.next).toContain(`agency-guard approve ${parsed.run.id}`);
  });
});