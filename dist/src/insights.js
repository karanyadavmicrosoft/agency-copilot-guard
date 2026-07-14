import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { loadRun, stateRoot } from "./state.js";
function workerUsages(record) {
    const workers = [record.evidence, record.advice].filter((worker) => worker !== undefined);
    for (const candidate of record.candidates) {
        workers.push(candidate.worker, ...candidate.repairWorkers);
        if (candidate.reviewWorker)
            workers.push(candidate.reviewWorker);
    }
    return workers.map((worker) => ({ requestedModel: worker.model, usage: worker.usage }));
}
function sumOptional(values) {
    const present = values.filter((value) => typeof value === "number");
    return present.length > 0 ? present.reduce((total, value) => total + value, 0) : undefined;
}
export function summarizeRunInsights(record) {
    const workers = workerUsages(record);
    const verification = [
        ...(record.operationResults ?? []),
        ...(record.operationVerification ?? []),
        ...record.candidates.flatMap((candidate) => candidate.verification),
    ];
    const usage = (field) => sumOptional(workers.map((worker) => worker.usage?.[field]));
    const inputTokens = usage("inputTokens");
    const outputTokens = usage("outputTokens");
    const cacheReadTokens = usage("cacheReadTokens");
    const cacheWriteTokens = usage("cacheWriteTokens");
    const reasoningTokens = usage("reasoningTokens");
    const nanoAiu = usage("totalNanoAiu");
    const premiumRequests = usage("premiumRequests");
    const modelDurationMs = usage("durationMs");
    return {
        runId: record.id,
        status: record.status,
        objective: record.spec.objective,
        preset: record.preset,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        requestedModels: [...new Set(workers.map((worker) => worker.requestedModel))],
        resolvedModels: [...new Set(workers.map((worker) => worker.usage?.resolvedModel).filter((model) => Boolean(model)))],
        modelCalls: workers.length,
        ...(inputTokens !== undefined ? { inputTokens } : {}),
        ...(outputTokens !== undefined ? { outputTokens } : {}),
        ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
        ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {}),
        ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
        ...(nanoAiu !== undefined ? { nanoAiu } : {}),
        ...(premiumRequests !== undefined ? { premiumRequests } : {}),
        ...(modelDurationMs !== undefined ? { modelDurationMs } : {}),
        escalations: record.escalationCount,
        retries: record.retryCount,
        verificationPassed: verification.filter((result) => result.passed).length,
        verificationFailed: verification.filter((result) => !result.passed).length,
        changedFiles: [...new Set(record.candidates.flatMap((candidate) => candidate.patchMetrics.changedFiles))].sort(),
        ...(record.error ? { error: record.error } : {}),
    };
}
export async function readInsights(runId) {
    let records;
    if (runId) {
        records = [await loadRun(runId)];
    }
    else {
        const directory = join(stateRoot(), "runs");
        let ids = [];
        try {
            ids = (await readdir(directory, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
        }
        catch (error) {
            if (error.code !== "ENOENT")
                throw error;
        }
        records = (await Promise.all(ids.map(async (id) => {
            try {
                return await loadRun(id);
            }
            catch {
                return undefined;
            }
        }))).filter((record) => record !== undefined);
    }
    const runs = records.map(summarizeRunInsights).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    const total = (field) => sumOptional(runs.map((run) => typeof run[field] === "number" ? run[field] : undefined));
    const inputTokens = total("inputTokens");
    const outputTokens = total("outputTokens");
    const cacheReadTokens = total("cacheReadTokens");
    const cacheWriteTokens = total("cacheWriteTokens");
    const reasoningTokens = total("reasoningTokens");
    const nanoAiu = total("nanoAiu");
    const premiumRequests = total("premiumRequests");
    const modelDurationMs = total("modelDurationMs");
    return {
        generatedAt: new Date().toISOString(),
        runs,
        totals: {
            runs: runs.length,
            completed: runs.filter((run) => run.status === "completed" || run.status === "applied").length,
            failed: runs.filter((run) => run.status === "failed").length,
            modelCalls: total("modelCalls") ?? 0,
            ...(inputTokens !== undefined ? { inputTokens } : {}),
            ...(outputTokens !== undefined ? { outputTokens } : {}),
            ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
            ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {}),
            ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
            ...(nanoAiu !== undefined ? { nanoAiu } : {}),
            ...(premiumRequests !== undefined ? { premiumRequests } : {}),
            ...(modelDurationMs !== undefined ? { modelDurationMs } : {}),
            escalations: total("escalations") ?? 0,
            retries: total("retries") ?? 0,
        },
    };
}
//# sourceMappingURL=insights.js.map