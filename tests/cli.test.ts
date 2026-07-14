import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { runCli } from "../src/cli.js";

describe("Agency Guard CLI", () => {
  const roots: string[] = [];
  const originalPath = process.env.PATH;

  afterEach(async () => {
    process.env.PATH = originalPath;
    delete process.env.AGENCY_GUARD_USER_HOME;
    delete process.env.AGENCY_GUARD_PACKAGE_SPEC;
    vi.restoreAllMocks();
    await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });

  it("installs portably, preserves other MCPs, edits models, and uninstalls without purging data", async () => {
    const home = await mkdtemp(join(tmpdir(), "agency-guard-home-"));
    const bin = await mkdtemp(join(tmpdir(), "agency-guard-bin-"));
    roots.push(home, bin);
    process.env.AGENCY_GUARD_USER_HOME = home;
    const fakeAgency = join(bin, "fake-agency.mjs");
    await writeFile(fakeAgency, "console.log('GitHub Copilot CLI test');\n");
    if (process.platform === "win32") await writeFile(join(bin, "agency.cmd"), `@ECHO OFF\r\n"${process.execPath}" "${fakeAgency}" %*\r\n`);
    else {
      const launcher = join(bin, "agency");
      await writeFile(launcher, `#!/bin/sh\nexec "${process.execPath}" "${fakeAgency}" "$@"\n`);
      await chmod(launcher, 0o755);
    }
    process.env.PATH = `${bin}${delimiter}${originalPath ?? ""}`;
    const mcpPath = join(home, ".copilot", "mcp-config.json");
    await mkdir(join(home, ".copilot"), { recursive: true });
    await writeFile(mcpPath, JSON.stringify({ mcpServers: { existing: { command: "keep" } } }));
    await mkdir(join(home, ".agency"), { recursive: true });
    await writeFile(join(home, ".agency", "orchestrator.yaml"), "version: 1\npreset: assurance\nsecurity:\n  allowedOperationPrefixes: [git push]\n");
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    expect(await runCli(["install"])).toBe(0);
    const mcp = JSON.parse(await readFile(mcpPath, "utf8")) as { mcpServers: Record<string, { command: string; args?: string[] }> };
    expect(mcp.mcpServers.existing).toEqual({ command: "keep" });
    expect(mcp.mcpServers["agency-guard"]).toMatchObject({
      command: "agency",
      args: ["mcp", "npx", "--package", "https://github.com/karanyadavmicrosoft/agency-copilot-guard/releases/download/v0.2.3/agency-copilot-guard-0.2.3.tgz", "serve"],
    });
    expect(await readFile(join(home, ".copilot", "agents", "agency-guard.md"), "utf8")).toContain("name: agency-guard");
    const migrated = parse(await readFile(join(home, ".agency", "guard.yaml"), "utf8")) as { preset: string; security?: unknown };
    expect(migrated.preset).toBe("assurance");
    expect(migrated.security).toBeUndefined();

    expect(await runCli(["models", "set", "review", "future-review-model"])).toBe(0);
    const config = parse(await readFile(join(home, ".agency", "guard.yaml"), "utf8")) as { roles: { review: { model: string } } };
    expect(config.roles.review.model).toBe("future-review-model");

    expect(await runCli(["uninstall"])).toBe(0);
    const after = JSON.parse(await readFile(mcpPath, "utf8")) as { mcpServers: Record<string, unknown> };
    expect(after.mcpServers.existing).toEqual({ command: "keep" });
    expect(after.mcpServers["agency-guard"]).toBeUndefined();
    await expect(readFile(join(home, ".copilot", "agents", "agency-guard.md"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(join(home, ".agency", "guard.yaml"), "utf8")).resolves.toContain("future-review-model");
  });
});