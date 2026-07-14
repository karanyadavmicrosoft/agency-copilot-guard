import type { RunRecord } from "./types.js";
export interface RunInsights {
    runId: string;
    status: RunRecord["status"];
    objective: string;
    preset: string;
    createdAt: string;
    updatedAt: string;
    requestedModels: string[];
    resolvedModels: string[];
    modelCalls: number;
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    reasoningTokens?: number;
    nanoAiu?: number;
    premiumRequests?: number;
    modelDurationMs?: number;
    escalations: number;
    retries: number;
    verificationPassed: number;
    verificationFailed: number;
    changedFiles: string[];
    error?: string;
}
export interface InsightsReport {
    generatedAt: string;
    runs: RunInsights[];
    totals: {
        runs: number;
        completed: number;
        failed: number;
        modelCalls: number;
        inputTokens?: number;
        outputTokens?: number;
        cacheReadTokens?: number;
        cacheWriteTokens?: number;
        reasoningTokens?: number;
        nanoAiu?: number;
        premiumRequests?: number;
        modelDurationMs?: number;
        escalations: number;
        retries: number;
    };
}
export declare function summarizeRunInsights(record: RunRecord): RunInsights;
export declare function readInsights(runId?: string): Promise<InsightsReport>;
