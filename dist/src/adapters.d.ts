import type { RoleConfig, WorkerResult } from "./types.js";
export declare function runWorker(role: RoleConfig, prompt: string, cwd: string, logRoot: string, shouldCancel?: () => Promise<boolean>): Promise<WorkerResult>;
