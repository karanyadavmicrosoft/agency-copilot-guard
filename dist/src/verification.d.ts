import type { VerificationResult } from "./types.js";
export declare function runVerification(commands: string[], cwd: string, options?: {
    timeoutMs?: number;
    allowedExecutables?: string[];
    shouldCancel?: () => Promise<boolean>;
    stopOnFailure?: boolean;
}): Promise<VerificationResult[]>;
