import { spawn } from "node:child_process";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { discoverAvailableModels, discoverCapabilities } from "./capabilities.js";
import { loadBenchmarkManifest, runBenchmark } from "./benchmark.js";
import { agencyGuardUserHome, loadConfig, userConfigPath } from "./config.js";
import { AGENT_CONTENT, AGENT_NAME, BENCHMARK_SAMPLE, SAMPLE_CONFIG } from "./assets.js";
import { PRESET_NAMES, ROLE_NAMES } from "./types.js";
import { parse, stringify } from "yaml";
import { grantRunApproval, stateRoot } from "./state.js";
import { readInsights } from "./insights.js";
const PACKAGE_SPEC = process.env.AGENCY_GUARD_PACKAGE_SPEC
    ?? "https://github.com/karanyadavmicrosoft/agency-copilot-guard/releases/download/v0.2.3/agency-copilot-guard-0.2.3.tgz";
function userPaths() {
    const home = agencyGuardUserHome();
    return {
        agent: join(home, ".copilot", "agents", `${AGENT_NAME}.md`),
        legacyAgent: join(home, ".copilot", "agents", "cost-orchestrator.md"),
        mcp: join(home, ".copilot", "mcp-config.json"),
        config: userConfigPath(),
        legacyConfig: join(home, ".agency", "orchestrator.yaml"),
    };
}
async function readMcp(path) {
    try {
        return JSON.parse(await readFile(path, "utf8"));
    }
    catch (error) {
        if (error.code === "ENOENT")
            return {};
        throw error;
    }
}
async function initialConfig(paths) {
    try {
        const legacy = (parse(await readFile(paths.legacyConfig, "utf8")) ?? {});
        delete legacy.security;
        return stringify(legacy);
    }
    catch (error) {
        if (error.code !== "ENOENT")
            throw error;
        return SAMPLE_CONFIG;
    }
}
async function install() {
    const paths = userPaths();
    const capabilities = await discoverCapabilities();
    if (!capabilities.some((capability) => capability.available))
        throw new Error("Agency Copilot is not available. Install Agency first from https://aka.ms/agency.");
    await mkdir(dirname(paths.agent), { recursive: true });
    await mkdir(dirname(paths.config), { recursive: true });
    await writeFile(paths.agent, AGENT_CONTENT, "utf8");
    await rm(paths.legacyAgent, { force: true });
    const mcp = await readMcp(paths.mcp);
    mcp.mcpServers ??= {};
    delete mcp.mcpServers["agency-orchestrator"];
    mcp.mcpServers["agency-guard"] = {
        type: "stdio",
        command: "agency",
        args: ["mcp", "npx", "--package", PACKAGE_SPEC, "serve"],
        tools: ["*"],
    };
    await writeFile(paths.mcp, `${JSON.stringify(mcp, null, 2)}\n`, "utf8");
    try {
        await access(paths.config);
    }
    catch {
        await writeFile(paths.config, await initialConfig(paths), "utf8");
    }
    console.log(`Agency Guard installed.\n\nStart:\n  agency-guard start\n\nCustomize models:\n  agency-guard models\n  agency-guard models set implement auto\n\nFiles:\n  Agent:  ${paths.agent}\n  Config: ${paths.config}\n  MCP:    ${paths.mcp}`);
    return 0;
}
async function uninstall(args) {
    const paths = userPaths();
    const mcp = await readMcp(paths.mcp);
    if (mcp.mcpServers) {
        delete mcp.mcpServers["agency-guard"];
        delete mcp.mcpServers["agency-orchestrator"];
        await writeFile(paths.mcp, `${JSON.stringify(mcp, null, 2)}\n`, "utf8");
    }
    await rm(paths.agent, { force: true });
    await rm(paths.legacyAgent, { force: true });
    if (args.includes("--purge")) {
        await rm(paths.config, { force: true });
        await rm(stateRoot(), { recursive: true, force: true });
    }
    console.log(args.includes("--purge") ? "Agency Guard uninstalled and local configuration/run data removed." : "Agency Guard uninstalled. Configuration and run history were preserved.");
    return 0;
}
async function doctor() {
    const capabilities = await discoverCapabilities();
    const paths = userPaths();
    const requiredPaths = { agent: paths.agent, mcp: paths.mcp, config: paths.config };
    const exists = Object.fromEntries(await Promise.all(Object.entries(requiredPaths).map(async ([key, path]) => {
        try {
            await access(path);
            return [key, true];
        }
        catch {
            return [key, false];
        }
    })));
    let config;
    let configError;
    try {
        config = await loadConfig(process.cwd());
    }
    catch (error) {
        configError = String(error);
    }
    console.log(JSON.stringify({
        capabilities, paths, exists, config,
        configError,
        packageSpec: PACKAGE_SPEC,
        modelResolution: "Models are user-controlled and preflighted before each run. 'auto' delegates model selection to Copilot Auto.",
    }, null, 2));
    return capabilities.some((item) => item.available) && Object.values(exists).every(Boolean) ? 0 : 1;
}
async function setPreset(value) {
    if (!value) {
        const config = await loadConfig(process.cwd());
        console.log(`Active preset: ${config.preset}\nAvailable: ${PRESET_NAMES.join(", ")}`);
        return 0;
    }
    if (!PRESET_NAMES.includes(value))
        throw new Error(`Unknown preset ${value}. Choose: ${PRESET_NAMES.join(", ")}`);
    const configPath = userConfigPath();
    let document = {};
    try {
        document = (parse(await readFile(configPath, "utf8")) ?? {});
    }
    catch (error) {
        if (error.code !== "ENOENT")
            throw error;
    }
    document.version ??= 1;
    document.preset = value;
    await mkdir(dirname(configPath), { recursive: true });
    await writeFile(configPath, stringify(document), "utf8");
    console.log(JSON.stringify({ preset: value, configPath }, null, 2));
    return 0;
}
async function models(args) {
    const configPath = userConfigPath();
    if (args[0] === "available") {
        const available = await discoverAvailableModels(process.cwd());
        console.log(`Available Agency Copilot models\n${available.map((model) => `  ${model}`).join("\n")}`);
        return 0;
    }
    if (args[0] === "set") {
        const role = args[1];
        const model = args[2];
        if (!role || !ROLE_NAMES.includes(role))
            throw new Error(`Unknown role ${role ?? ""}. Choose: ${ROLE_NAMES.join(", ")}`);
        if (!model)
            throw new Error("Usage: agency-guard models set <role> <model>");
        let document = {};
        try {
            document = (parse(await readFile(configPath, "utf8")) ?? {});
        }
        catch (error) {
            if (error.code !== "ENOENT")
                throw error;
        }
        const roleDocument = (document.roles ?? {});
        roleDocument[role] = { ...(roleDocument[role] ?? {}), model };
        document.version ??= 1;
        document.roles = roleDocument;
        await mkdir(dirname(configPath), { recursive: true });
        await writeFile(configPath, stringify(document), "utf8");
        console.log(`${role} model set to ${model}. Availability will be checked before execution.`);
        return 0;
    }
    if (args[0] === "reset") {
        const role = args[1];
        if (!role || !ROLE_NAMES.includes(role))
            throw new Error(`Unknown role ${role ?? ""}. Choose: ${ROLE_NAMES.join(", ")}`);
        let document = {};
        try {
            document = (parse(await readFile(configPath, "utf8")) ?? {});
        }
        catch (error) {
            if (error.code !== "ENOENT")
                throw error;
        }
        const roleDocument = (document.roles ?? {});
        if (roleDocument[role])
            delete roleDocument[role].model;
        document.roles = roleDocument;
        await writeFile(configPath, stringify(document), "utf8");
        console.log(`${role} model reset to the package default.`);
        return 0;
    }
    const config = await loadConfig(process.cwd());
    console.log(`Models (${configPath})\n${ROLE_NAMES.map((role) => `  ${role.padEnd(12)} ${config.roles[role].model}`).join("\n")}`);
    return 0;
}
async function configCommand(args) {
    const path = userConfigPath();
    if (args[0] === "path") {
        console.log(path);
        return 0;
    }
    console.log(stringify(await loadConfig(process.cwd())));
    return 0;
}
async function approve(args, action) {
    const runId = args[0];
    if (!runId)
        throw new Error(action === "execute" ? "Usage: agency-guard approve <run-id>" : "Usage: agency-guard approve-apply <run-id> <candidate-id> [--allow-unverified]");
    const candidateId = action === "apply" ? args[1] : undefined;
    await grantRunApproval(runId, action, candidateId, args.includes("--allow-unverified"));
    console.log(action === "execute" ? `Approved one execution for run ${runId}. Return to Agency Copilot and confirm.` : `Approved one application of candidate ${candidateId} for run ${runId}. Return to Agency Copilot and confirm.`);
    return 0;
}
async function insights(args) {
    const json = args.includes("--json");
    const runId = args.find((arg) => !arg.startsWith("--"));
    const report = await readInsights(runId);
    if (json)
        console.log(JSON.stringify(report, null, 2));
    else {
        console.log(`Agency Guard insights\n  Runs: ${report.totals.runs} (${report.totals.completed} completed, ${report.totals.failed} failed)\n  Model calls: ${report.totals.modelCalls}\n  Input tokens: ${report.totals.inputTokens ?? "not emitted"}\n  Output tokens: ${report.totals.outputTokens ?? "not emitted"}\n  Cache read tokens: ${report.totals.cacheReadTokens ?? "not emitted"}\n  Reasoning tokens: ${report.totals.reasoningTokens ?? "not emitted"}\n  nano-AIU: ${report.totals.nanoAiu ?? "not emitted"}\n  Premium requests: ${report.totals.premiumRequests ?? "not emitted"}\n  Escalations: ${report.totals.escalations}\n  Retries: ${report.totals.retries}`);
        for (const run of report.runs.slice(0, runId ? 1 : 10)) {
            console.log(`\n${run.runId}  ${run.status}\n  ${run.objective}\n  Models: ${run.requestedModels.join(", ") || "none"} -> ${run.resolvedModels.join(", ") || "not emitted"}\n  Calls: ${run.modelCalls}, input/output: ${run.inputTokens ?? "?"}/${run.outputTokens ?? "?"}, verification: ${run.verificationPassed} passed/${run.verificationFailed} failed`);
        }
    }
    return 0;
}
async function benchmark(args) {
    const manifestPath = args[0];
    if (!manifestPath)
        throw new Error("Usage: agency-guard benchmark <manifest.yaml> [output.json]");
    const outputPath = resolve(args[1] ?? `benchmark-${Date.now()}.json`);
    const manifest = await loadBenchmarkManifest(manifestPath);
    const result = await runBenchmark(manifest, outputPath);
    console.log(JSON.stringify({ outputPath, tasks: result.tasks.length }, null, 2));
    return result.tasks.every((task) => task.auto.status !== "failed" && task.orchestrator.status !== "failed") ? 0 : 1;
}
async function launch(args) {
    const cwdIndex = args.indexOf("--cwd");
    const cwd = cwdIndex >= 0 ? resolve(args[cwdIndex + 1] ?? ".") : process.cwd();
    const configIndex = args.indexOf("--config");
    const configPath = configIndex >= 0 ? resolve(args[configIndex + 1] ?? "") : undefined;
    const config = await loadConfig(cwd, configPath);
    const agencyArgs = ["copilot", "--agent", AGENT_NAME, "--model", config.roles.architect.model];
    if (config.copilotMaxAiCredits !== undefined)
        agencyArgs.push("--max-ai-credits", String(config.copilotMaxAiCredits));
    return new Promise((resolveExit, reject) => {
        const child = spawn("agency", agencyArgs, { cwd, stdio: "inherit" });
        child.on("error", reject);
        child.on("close", (code) => resolveExit(code ?? 1));
    });
}
export async function runCli(args) {
    const [command, ...rest] = args;
    if (command === "install")
        return install();
    if (command === "uninstall")
        return uninstall(rest);
    if (command === "doctor")
        return doctor();
    if (command === "start" || command === "launch")
        return launch(rest);
    if (command === "preset")
        return setPreset(rest[0] ?? "");
    if (command === "models")
        return models(rest);
    if (command === "config")
        return configCommand(rest);
    if (command === "approve")
        return approve(rest, "execute");
    if (command === "approve-apply")
        return approve(rest, "apply");
    if (command === "insights")
        return insights(rest);
    if (command === "benchmark")
        return benchmark(rest);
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
    console.error("Agency Guard\n\nUsage:\n  agency-guard install\n  agency-guard start [--cwd <repo>]\n  agency-guard models\n  agency-guard models available\n  agency-guard models set <role> <model>\n  agency-guard models reset <role>\n  agency-guard preset [name]\n  agency-guard config [path]\n  agency-guard approve <run-id>\n  agency-guard approve-apply <run-id> <candidate-id> [--allow-unverified]\n  agency-guard insights [run-id] [--json]\n  agency-guard doctor\n  agency-guard uninstall [--purge]");
    return 2;
}
//# sourceMappingURL=cli.js.map