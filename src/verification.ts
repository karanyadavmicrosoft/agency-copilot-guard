import { parseArgsStringToArgv } from "string-argv";
import type { VerificationResult } from "./types.js";
import { runProcess } from "./process.js";

function executableOf(value: string): string {
  return value.replaceAll("\\", "/").split("/").pop()?.toLowerCase() ?? "";
}

export async function runVerification(
  commands: string[],
  cwd: string,
  options: { timeoutMs?: number; allowedExecutables?: string[]; shouldCancel?: () => Promise<boolean>; stopOnFailure?: boolean } = {},
): Promise<VerificationResult[]> {
  const results: VerificationResult[] = [];
  for (const command of commands) {
    let argv: string[];
    try {
      argv = parseArgsStringToArgv(command);
    } catch (error) {
      results.push({
        command,
        exitCode: null,
        stdout: "",
        stderr: `Verification command could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
        passed: false,
        durationMs: 0,
      });
      break;
    }
    const executable = argv.shift();
    if (!executable) {
      results.push({ command, exitCode: null, stdout: "", stderr: "Verification command is empty.", passed: false, durationMs: 0 });
      break;
    }
    const allowed = options.allowedExecutables?.map((item) => item.toLowerCase());
    if (allowed && !allowed.includes(executableOf(executable))) {
      results.push({
        command, exitCode: null, stdout: "", stderr: `Verification executable is not allowlisted: ${executableOf(executable)}`,
        passed: false, durationMs: 0,
      });
      break;
    }
    const result = await runProcess({ executable, args: argv, cwd, timeoutMs: options.timeoutMs ?? 600_000, shouldCancel: options.shouldCancel });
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