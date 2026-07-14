import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { RoleConfig, WorkerResult, WorkerUsage } from "./types.js";
import { runProcess } from "./process.js";

const DEFAULT_TIMEOUT_SECONDS = 600;

async function findFiles(root: string, name: string): Promise<string[]> {
  try {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name === name)
      .map((entry) => join(entry.parentPath, entry.name));
  } catch {
    return [];
  }
}

async function readCopilotUsage(logRoot: string): Promise<WorkerUsage | undefined> {
  const eventFiles = await findFiles(logRoot, "events.jsonl");
  for (const path of eventFiles.reverse()) {
    const lines = (await readFile(path, "utf8")).trim().split(/\r?\n/).reverse();
    for (const line of lines) {
      try {
        const event = JSON.parse(line) as { type?: string; data?: Record<string, unknown> };
        if (event.type !== "session.shutdown" || !event.data) continue;
        const tokenDetails = event.data.tokenDetails as Record<string, { tokenCount?: number }> | undefined;
        const modelMetrics = event.data.modelMetrics as Record<string, unknown> | undefined;
        return {
          resolvedModel: event.data.currentModel as string | undefined ?? Object.keys(modelMetrics ?? {})[0],
          aiCredits: event.data.totalAiCredits as number | undefined,
          inputTokens: tokenDetails?.input?.tokenCount,
          outputTokens: tokenDetails?.output?.tokenCount,
          cacheReadTokens: tokenDetails?.cache_read?.tokenCount,
          cacheWriteTokens: tokenDetails?.cache_write?.tokenCount,
          totalNanoAiu: event.data.totalNanoAiu as number | undefined,
          premiumRequests: event.data.totalPremiumRequests as number | undefined,
          durationMs: event.data.totalApiDurationMs as number | undefined,
        };
      } catch {
        continue;
      }
    }
  }
  return undefined;
}

export async function runWorker(
  role: RoleConfig,
  prompt: string,
  cwd: string,
  logRoot: string,
  shouldCancel?: () => Promise<boolean>,
): Promise<WorkerResult> {
  const tools = role.permission === "read-only" ? ["view", "grep", "glob"] : ["view", "grep", "glob", "edit", "powershell"];
  const args = [
    "--log-dir", logRoot, "copilot", "--prompt", prompt, "--model", role.model,
    "--silent", "--no-ask-user", "--disable-builtin-mcps",
    "--disable-mcp-server", "agency-guard", "--disable-mcp-server", "agency-orchestrator", "--disable-mcp-server", "asa",
    "--available-tools", ...tools, "--allow-tool", ...tools,
  ];
  if (role.maxAiCredits !== undefined) args.push("--max-ai-credits", String(role.maxAiCredits));
  try {
    const result = await runProcess({ executable: "agency", args, cwd, timeoutMs: (role.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS) * 1000, shouldCancel });
    return {
      status: result.cancelled ? "cancelled" : result.timedOut ? "timeout" : result.exitCode === 0 ? "complete" : "failed", engine: "copilot", model: role.model,
      exitCode: result.exitCode, output: result.stdout.trim(), stderr: result.stderr.trim(),
      usage: { ...(await readCopilotUsage(logRoot)), durationMs: result.durationMs }, command: ["agency", ...args],
    };
  } catch (error) {
    return { status: "unavailable", engine: "copilot", model: role.model, exitCode: null, output: "", stderr: String(error), command: ["agency", ...args] };
  }
}
