import type { GuardReport, PatchMetrics } from "./types.js";
export interface RepositoryState {
    root: string;
    head: string;
    branch: string;
}
export declare function inspectRepository(path: string, requireClean?: boolean): Promise<RepositoryState>;
export declare function createWorktree(repository: RepositoryState, path: string): Promise<void>;
export declare function capturePatch(worktree: string, patchPath: string): Promise<{
    patch: string;
    summary: string;
    metrics: PatchMetrics;
}>;
export declare function applyPatch(repository: RepositoryState, patchPath: string): Promise<void>;
export declare function removeWorktree(repositoryRoot: string, path: string): Promise<void>;
export declare function candidateWorktreePath(stateRoot: string, runId: string, candidateId: string): string;
export declare function enforcePatchGuards(worktree: string, allowedFiles: string[]): Promise<GuardReport>;
