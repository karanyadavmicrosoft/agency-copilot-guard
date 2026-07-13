import { describe, expect, it } from "vitest";
import { runVerification } from "../src/verification.js";

describe("runVerification", () => {
  it("stops after the first failing command", async () => {
    const fail = process.platform === "win32" ? "exit /b 7" : "exit 7";
    const shouldNotRun = process.platform === "win32" ? "exit /b 0" : "exit 0";
    const results = await runVerification([fail, shouldNotRun], process.cwd(), 5_000);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ passed: false, exitCode: 7 });
  });
});