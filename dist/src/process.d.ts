export interface ProcessRequest {
    executable: string;
    args: string[];
    cwd: string;
    stdin?: string;
    timeoutMs: number;
    env?: NodeJS.ProcessEnv;
    shouldCancel?: (() => Promise<boolean>) | undefined;
}
export interface ProcessResult {
    exitCode: number | null;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    cancelled: boolean;
    durationMs: number;
}
export declare function runProcess(request: ProcessRequest): Promise<ProcessResult>;
