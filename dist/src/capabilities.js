import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { runProcess } from "./process.js";
const MODEL_CACHE_TTL_MS = 15 * 60_000;
const MODEL_CACHE_FALLBACK_TTL_MS = 24 * 60 * 60_000;
export function readUsableModelCache(catalog, maximumAgeMs, now = Date.now()) {
    if (!catalog.fetchedAt || !Array.isArray(catalog.models) || catalog.models.length === 0)
        return undefined;
    const fetchedAt = Date.parse(catalog.fetchedAt);
    if (!Number.isFinite(fetchedAt) || now - fetchedAt >= maximumAgeMs)
        return undefined;
    return catalog.models;
}
async function findProcessLogs(directory) {
    const results = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory())
            results.push(...await findProcessLogs(path));
        else if (entry.isFile() && entry.name.startsWith("process-") && entry.name.endsWith(".log"))
            results.push(path);
    }
    return results;
}
export async function parseAvailableModelsFromLogs(logRoot) {
    const models = new Set();
    for (const path of await findProcessLogs(logRoot)) {
        const content = await readFile(path, "utf8");
        for (const match of content.matchAll(/(?:\\"|")id(?:\\"|")\s*:\s*(?:\\"|")([^"\\]+)(?:\\"|")/g)) {
            if (match[1])
                models.add(match[1]);
        }
    }
    return [...models].sort();
}
export async function discoverAvailableModels(cwd = process.cwd()) {
    const injected = process.env.AGENCY_ORCHESTRATOR_AVAILABLE_MODELS;
    if (injected)
        return injected.split(",").map((model) => model.trim()).filter(Boolean).sort();
    const cachePath = join(homedir(), ".agency", "orchestrator", "model-catalog.json");
    let fallbackModels;
    if (process.env.AGENCY_ORCHESTRATOR_REFRESH_MODELS !== "1") {
        try {
            const cache = JSON.parse(await readFile(cachePath, "utf8"));
            const freshModels = readUsableModelCache(cache, MODEL_CACHE_TTL_MS);
            if (freshModels)
                return freshModels;
            fallbackModels = readUsableModelCache(cache, MODEL_CACHE_FALLBACK_TTL_MS);
        }
        catch {
            // Missing or malformed cache is refreshed below.
        }
    }
    const logRoot = await mkdtemp(join(tmpdir(), "agency-model-discovery-"));
    try {
        await runProcess({
            executable: "agency",
            args: [
                "--log-dir", logRoot, "copilot", "--prompt", "model discovery preflight", "--model", "agency-orchestrator-invalid-sentinel",
                "--silent", "--no-ask-user", "--disable-builtin-mcps", "--available-tools", "", "--max-ai-credits", "30",
            ],
            cwd,
            timeoutMs: 30_000,
        });
        const models = await parseAvailableModelsFromLogs(logRoot);
        if (models.length === 0) {
            if (fallbackModels)
                return fallbackModels;
            throw new Error("Copilot model discovery returned no model IDs and no recent cached catalog is available.");
        }
        await mkdir(join(homedir(), ".agency", "orchestrator"), { recursive: true });
        await writeFile(cachePath, `${JSON.stringify({ fetchedAt: new Date().toISOString(), models }, null, 2)}\n`, "utf8");
        return models;
    }
    finally {
        await rm(logRoot, { recursive: true, force: true });
    }
}
export function validateRouteModels(config, plan, availableModels, includeArchitect = true) {
    const available = new Set(availableModels);
    const required = new Set(plan.steps.filter((step) => step.executor === "agency-copilot").map((step) => step.model).filter(Boolean));
    for (const model of required) {
        if (model === "auto")
            continue;
        if (!available.has(model))
            throw new Error(`Configured Agency Copilot model is not available to this account: ${model}`);
    }
    if (includeArchitect && !available.has(config.roles.architect.model)) {
        throw new Error(`Configured architect model is not available to this account: ${config.roles.architect.model}`);
    }
}
export async function discoverCapabilities() {
    try {
        const result = await runProcess({ executable: "agency", args: ["copilot", "--version"], cwd: process.cwd(), timeoutMs: 10_000 });
        const version = `${result.stdout}${result.stderr}`.trim().split(/\r?\n/).find((line) => /Copilot|version/i.test(line));
        return [{
                engine: "copilot",
                available: result.exitCode === 0,
                executable: "agency copilot",
                ...(version ? { version } : {}),
                ...(result.exitCode === 0 ? {} : { error: result.stderr || result.stdout }),
            }];
    }
    catch (error) {
        return [{ engine: "copilot", available: false, error: String(error) }];
    }
}
//# sourceMappingURL=capabilities.js.map