import { spawn } from "node:child_process";
import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverCapabilities } from "./capabilities.js";
import { loadConfig } from "./config.js";
import { AGENT_CONTENT, AGENT_NAME, SAMPLE_CONFIG } from "./assets.js";

function projectRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
}

async function install(): Promise<number> {
  const root = projectRoot();
  const agentPath = join(homedir(), ".copilot", "agents", `${AGENT_NAME}.md`);
  const mcpPath = join(homedir(), ".copilot", "mcp-config.json");
  const configPath = join(homedir(), ".agency", "orchestrator.yaml");
  await mkdir(dirname(agentPath), { recursive: true });
  await mkdir(dirname(configPath), { recursive: true });
  await writeFile(agentPath, AGENT_CONTENT, "utf8");

  let mcp: { mcpServers?: Record<string, unknown> } = {};
  try { mcp = JSON.parse(await readFile(mcpPath, "utf8")) as typeof mcp; } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  mcp.mcpServers ??= {};
  mcp.mcpServers["agency-orchestrator"] = {
    type: "stdio",
    command: process.execPath,
    args: [join(root, "dist", "src", "index.js"), "serve"],
    tools: ["*"],
  };
  await writeFile(mcpPath, `${JSON.stringify(mcp, null, 2)}\n`, "utf8");

  try { await access(configPath); } catch { await writeFile(configPath, SAMPLE_CONFIG, "utf8"); }
  console.log(JSON.stringify({ installed: true, agentPath, mcpPath, configPath }, null, 2));
  return 0;
}

async function doctor(): Promise<number> {
  const capabilities = await discoverCapabilities();
  const paths = {
    agent: join(homedir(), ".copilot", "agents", `${AGENT_NAME}.md`),
    mcp: join(homedir(), ".copilot", "mcp-config.json"),
    config: join(homedir(), ".agency", "orchestrator.yaml"),
  };
  const exists = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, path]) => {
    try { await access(path); return [key, true]; } catch { return [key, false]; }
  })));
  console.log(JSON.stringify({ capabilities, paths, exists }, null, 2));
  return capabilities.some((item) => item.available) && Object.values(exists).every(Boolean) ? 0 : 1;
}

async function launch(args: string[]): Promise<number> {
  const cwdIndex = args.indexOf("--cwd");
  const cwd = cwdIndex >= 0 ? resolve(args[cwdIndex + 1] ?? ".") : process.cwd();
  const configIndex = args.indexOf("--config");
  const configPath = configIndex >= 0 ? resolve(args[configIndex + 1] ?? "") : undefined;
  const config = await loadConfig(cwd, configPath);
  const agencyArgs = ["copilot", "--agent", AGENT_NAME, "--model", config.roles.architect.model];
  if (config.copilotMaxAiCredits !== undefined) agencyArgs.push("--max-ai-credits", String(config.copilotMaxAiCredits));
  return new Promise((resolveExit, reject) => {
    const child = spawn("agency", agencyArgs, { cwd, stdio: "inherit", shell: process.platform === "win32" });
    child.on("error", reject);
    child.on("close", (code) => resolveExit(code ?? 1));
  });
}

export async function runCli(args: string[]): Promise<number> {
  const [command, ...rest] = args;
  if (command === "install") return install();
  if (command === "doctor") return doctor();
  if (command === "launch") return launch(rest);
  if (command === "sample-config") {
    const destination = resolve(rest[0] ?? "orchestrator.yaml");
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, SAMPLE_CONFIG, "utf8");
    console.log(destination);
    return 0;
  }
  console.error("Usage: agency-orchestrator <install|doctor|launch|sample-config|serve>");
  return 2;
}