import { z } from "zod";
import type { VerificationResult } from "./types.js";
declare const manifestSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    repositoryPath: z.ZodString;
    configPath: z.ZodOptional<z.ZodString>;
    maxAiCreditsPerSession: z.ZodNumber;
    infrastructureRetries: z.ZodDefault<z.ZodNumber>;
    repetitions: z.ZodDefault<z.ZodNumber>;
    tasks: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        objective: z.ZodString;
        files: z.ZodDefault<z.ZodArray<z.ZodString>>;
        interfaces: z.ZodDefault<z.ZodArray<z.ZodString>>;
        constraints: z.ZodDefault<z.ZodArray<z.ZodString>>;
        acceptance: z.ZodArray<z.ZodString>;
        postCompletionChecks: z.ZodDefault<z.ZodArray<z.ZodString>>;
        risk: z.ZodOptional<z.ZodEnum<{
            critical: "critical";
            tiny: "tiny";
            routine: "routine";
            high: "high";
        }>>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type BenchmarkManifest = z.infer<typeof manifestSchema>;
interface LaneMetrics {
    status: "accepted" | "rejected" | "failed" | "inconclusive";
    wallClockMs: number;
    firstAttemptAcceptance: boolean;
    requestedModel: string;
    resolvedModels: string[];
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    aiCredits?: number;
    nanoAiu?: number;
    premiumRequests?: number;
    escalations: number;
    retries: number;
    defectsAfterCompletion: number;
    humanInterventions: number;
    modelCalls: number;
    infrastructureRetries: number;
    patchApplied: boolean;
    verification: VerificationResult[];
    postCompletionChecks: VerificationResult[];
    patchMetrics?: {
        filesChanged: number;
        linesAdded: number;
        linesDeleted: number;
    };
    error?: string;
}
export interface BenchmarkResult {
    version: 1;
    createdAt: string;
    benchmarkSignature: string;
    repository: {
        root: string;
        head: string;
        branch: string;
    };
    maxAiCreditsPerSession: number;
    tasks: Array<{
        name: string;
        auto: LaneMetrics;
        orchestrator: LaneMetrics;
    }>;
    notes: string[];
}
export declare function loadBenchmarkManifest(path: string): Promise<BenchmarkManifest>;
export declare function runBenchmark(manifest: BenchmarkManifest, outputPath: string): Promise<BenchmarkResult>;
export {};
