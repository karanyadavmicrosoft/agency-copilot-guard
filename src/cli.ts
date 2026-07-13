import { spawn } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverCapabilities } from "./capabilities.js";
import { loadBenchmarkManifest, runBenchmark } from "./benchmark.js";
import { loadConfig } from "./config.js";
import { AGENT_CONTENT, AGENT_NAME, BENCHMARK_SAMPLE, SAMPLE_CONFIG } from "./assets.js";
import { PRESET_NAMES, type PresetName } from "./types.js";
import { parse, stringify } from "yaml";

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
  let config;
  let configError;
  try { config = await loadConfig(process.cwd()); } catch (error) { configError = String(error); }
  console.log(JSON.stringify({
    capabilities, paths, exists, config,
    configError,
    modelResolution: "Model slugs are user-configurable and validated by Agency Copilot when a session starts; doctor does not claim account availability.",
  }, null, 2));
  return capabilities.some((item) => item.available) && Object.values(exists).every(Boolean) ? 0 : 1;
}

async function setPreset(value: string): Promise<number> {
  if (!PRESET_NAMES.includes(value as PresetName)) throw new Error(`Unknown preset ${value}. Choose: ${PRESET_NAMES.join(", ")}`);
  const configPath = join(homedir(), ".agency", "orchestrator.yaml");
  let document: Record<string, unknown> = {};
  try { document = (parse(await readFile(configPath, "utf8")) ?? {}) as Record<string, unknown>; } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  document.version ??= 1;
  document.preset = value;
  await mkdir(dirname(configPath), { recursive: true });
  await writeFile(configPath, stringify(document), "utf8");
  console.log(JSON.stringify({ preset: value, configPath }, null, 2));
  return 0;
}

async function benchmark(args: string[]): Promise<number> {
  const manifestPath = args[0];
  if (!manifestPath) throw new Error("Usage: agency-orchestrator benchmark <manifest.yaml> [output.json]");
  const outputPath = resolve(args[1] ?? `benchmark-${Date.now()}.json`);
  const manifest = await loadBenchmarkManifest(manifestPath);
  const result = await runBenchmark(manifest, outputPath);
  console.log(JSON.stringify({ outputPath, tasks: result.tasks.length }, null, 2));
  return result.tasks.every((task) => task.auto.status !== "failed" && task.orchestrator.status !== "failed") ? 0 : 1;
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
  if (command === "preset") return setPreset(rest[0] ?? "");
  if (command === "benchmark") return benchmark(rest);
  if (command === "benchmark-sample") {
    const destination = resolve(rest[0] ?? "benchmark.example.yaml");
    await writeFile(destination, BENCHMARK_SAMPLE, "utf8");
    console.log(destination);
    return 0;
  }
  if (command === "sample-config") {
    const destination = resolve(rest[0] ?? "orchestrator.yaml");
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, SAMPLE_CONFIG, "utf8");
    console.log(destination);
    return 0;
  }
  console.error("Usage: agency-orchestrator <install|doctor|launch|preset|benchmark|benchmark-sample|sample-config|serve>");
  return 2;
}