import { describe, expect, it } from "vitest";
import { runVerification } from "../src/verification.js";

describe("runVerification", () => {
  it("stops after the first failing command", async () => {
    const fail = `"${process.execPath}" -e "process.exit(7)"`;
    const shouldNotRun = `"${process.execPath}" -e "process.exit(0)"`;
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

  it("does not interpret shell separators or command substitutions", async () => {
    const command = `"${process.execPath}" -e "process.stdout.write(process.argv.slice(1).join(','))" "&" "$(unknown-tool)"`;
    const results = await runVerification([command], process.cwd(), {
      allowedExecutables: [process.platform === "win32" ? "node.exe" : "node"],
    });
    expect(results[0]).toMatchObject({ passed: true, exitCode: 0 });
    expect(results[0]?.stdout).toBe("&,$(unknown-tool)");
  });
});