import type { Capability } from "./types.js";
import { runProcess } from "./process.js";

export async function discoverCapabilities(): Promise<Capability[]> {
  try {
    const result = await runProcess({ executable: "agency", args: ["copilot", "--version"], cwd: process.cwd(), timeoutMs: 10_000 });
    const version = `${result.stdout}${result.stderr}`.trim().split(/\r?\n/).find((line) => /Copilot|version/i.test(line));
    return [{
      engine: "copilot",
      available: result.exitCode === 0,
      executable: "agency copilot",
      ...(version ? { version } : {}),
      ...(result.exitCode === 0 ? {} : { error: result.stderr || result.stdout }),
    }];
  } catch (error) {
    return [{ engine: "copilot", available: false, error: String(error) }];
  }
}