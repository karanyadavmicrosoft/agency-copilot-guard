import { describe, expect, it } from "vitest";
import { runProcess } from "../src/process.js";

describe("runProcess", () => {
  it("captures stdout and exit status", async () => {
    const result = await runProcess({
      executable: process.execPath,
      args: ["-e", "process.stdout.write('ok')"],
      cwd: process.cwd(),
      timeoutMs: 5_000,
    });
    expect(result).toMatchObject({ exitCode: 0, stdout: "ok", timedOut: false });
  });

  it("terminates a process at its deadline", async () => {
    const result = await runProcess({
      executable: process.execPath,
      args: ["-e", "setInterval(() => {}, 1000)"],
      cwd: process.cwd(),
      timeoutMs: 100,
    });
    expect(result.timedOut).toBe(true);
  });

  it("terminates an active process when cancellation is requested", async () => {
    const started = Date.now();
    const result = await runProcess({
      executable: process.execPath,
      args: ["-e", "setInterval(() => {}, 1000)"],
      cwd: process.cwd(),
      timeoutMs: 5_000,
      shouldCancel: async () => Date.now() - started > 100,
    });
    expect(result.cancelled).toBe(true);
    expect(result.timedOut).toBe(false);
  });
});