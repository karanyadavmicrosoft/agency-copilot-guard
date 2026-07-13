import type { VerificationResult } from "./types.js";
import { runProcess } from "./process.js";

function executableOf(command: string): string {
  const trimmed = command.trim();
  const match = trimmed.match(/^"([^"]+)"|^'([^']+)'|^(\S+)/);
  const value = match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
  return value.replaceAll("\\", "/").split("/").pop()?.toLowerCase() ?? "";
}

const SHELL_METACHARACTERS = /(?:&&|\|\||[|;<>`\r\n])/;

export async function runVerification(
  commands: string[],
  cwd: string,
  options: { timeoutMs?: number; allowedExecutables?: string[]; shouldCancel?: () => Promise<boolean>; stopOnFailure?: boolean } = {},
): Promise<VerificationResult[]> {
  const results: VerificationResult[] = [];
  for (const command of commands) {
    if (SHELL_METACHARACTERS.test(command)) {
      results.push({
        command,
        exitCode: null,
        stdout: "",
        stderr: "Compound shell syntax and redirection are not allowed in verification commands.",
        passed: false,
        durationMs: 0,
      });
      break;
    }
    const allowed = options.allowedExecutables?.map((item) => item.toLowerCase());
    if (allowed && !allowed.includes(executableOf(command))) {
      results.push({
        command, exitCode: null, stdout: "", stderr: `Verification executable is not allowlisted: ${executableOf(command)}`,
        passed: false, durationMs: 0,
      });
      break;
    }
    const executable = process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : "/bin/sh";
    const args = process.platform === "win32" ? ["/d", "/s", "/c", command] : ["-lc", command];
    const result = await runProcess({ executable, args, cwd, timeoutMs: options.timeoutMs ?? 600_000, shouldCancel: options.shouldCancel });
    results.push({
      command,
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      passed: result.exitCode === 0 && !result.timedOut && !result.cancelled,
      durationMs: result.durationMs,
    });
    if ((result.exitCode !== 0 || result.timedOut || result.cancelled) && options.stopOnFailure !== false) break;
  }
  return results;
}