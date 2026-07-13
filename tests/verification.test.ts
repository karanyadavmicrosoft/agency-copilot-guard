import { describe, expect, it } from "vitest";
import { runVerification } from "../src/verification.js";

describe("runVerification", () => {
  it("stops after the first failing command", async () => {
    const fail = process.platform === "win32" ? "exit /b 7" : "exit 7";
    const shouldNotRun = process.platform === "win32" ? "exit /b 0" : "exit 0";
    const results = await runVerification([fail, shouldNotRun], process.cwd(), { timeoutMs: 5_000 });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ passed: false, exitCode: 7 });
  });

  it("blocks verification executables outside the allowlist", async () => {
    const results = await runVerification(["unknown-tool --dangerous"], process.cwd(), {
      allowedExecutables: ["node", "git"],
    });
    expect(results[0]).toMatchObject({ passed: false, exitCode: null });
    expect(results[0]?.stderr).toContain("not allowlisted");
  });

  it("blocks compound shell commands even when the first executable is allowed", async () => {
    const results = await runVerification(["npm test && unknown-tool"], process.cwd(), {
      allowedExecutables: ["npm"],
    });
    expect(results[0]).toMatchObject({ passed: false, exitCode: null });
    expect(results[0]?.stderr).toContain("Compound shell syntax");
  });
});