import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("model configuration", () => {
  const roots: string[] = [];
  afterEach(async () => Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true }))));

  it("accepts future Agency Copilot model slugs without claiming availability", async () => {
    const root = await mkdtemp(join(tmpdir(), "agency-config-"));
    roots.push(root);
    const path = join(root, "config.yaml");
    await writeFile(path, "version: 1\nroles:\n  architect:\n    model: claude-opus-4.8\n  advisor:\n    model: gpt-5.6\n");
    const config = await loadConfig(root, path);
    expect(config.roles.architect.model).toBe("claude-opus-4.8");
    expect(config.roles.advisor.model).toBe("gpt-5.6");
  });
});