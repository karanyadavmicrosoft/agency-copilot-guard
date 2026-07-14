import type { RunRecord } from "./types.js";
export declare function stateRoot(): string;
export declare function createRunIdentity(): {
    id: string;
};
type ApprovalAction = "execute" | "apply";
export declare function grantRunApproval(id: string, action: ApprovalAction, candidateId?: string, allowUnverified?: boolean): Promise<void>;
export declare function consumeRunApproval(id: string, action: ApprovalAction, candidateId?: string): Promise<{
    allowUnverified: boolean;
}>;
export declare function runDirectory(id: string): string;
export declare function saveRun(record: RunRecord): Promise<void>;
export declare function loadRun(id: string): Promise<RunRecord>;
export declare function acquireRunLock(id: string, staleMinutes: number): Promise<() => Promise<void>>;
export declare function requestCancellation(id: string): Promise<RunRecord>;
export declare function assertNotCancelled(id: string): Promise<void>;
export declare function resumeFailedRun(id: string): Promise<RunRecord>;
export declare function isCancellationRequested(id: string): Promise<boolean>;
export {};
