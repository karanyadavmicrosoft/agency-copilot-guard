import type { VerificationResult } from "./types.js";
import { runProcess } from "./process.js";

export async function runVerification(commands: string[], cwd: string, timeoutMs = 600_000): Promise<VerificationResult[]> {
  const results: VerificationResult[] = [];
  for (const command of commands) {
    const executable = process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : "/bin/sh";
    const args = process.platform === "win32" ? ["/d", "/s", "/c", command] : ["-lc", command];
    const result = await runProcess({ executable, args, cwd, timeoutMs });
    results.push({
      command,
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      passed: result.exitCode === 0 && !result.timedOut,
      durationMs: result.durationMs,
    });
    if (result.exitCode !== 0 || result.timedOut) break;
  }
  return results;
}