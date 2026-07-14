import type { Risk, RunRecord, TaskSpec } from "./types.js";
export declare function prepareRun(input: {
    repositoryPath: string;
    risk?: Risk;
    spec: TaskSpec;
    configPath?: string;
    availableModels?: string[];
}): Promise<{
    record: RunRecord;
}>;
export declare function executeRun(id: string): Promise<RunRecord>;
export declare function applyCandidate(id: string, candidateId: string): Promise<RunRecord>;
export declare function readCandidatePatch(id: string, candidateId: string): Promise<string>;
