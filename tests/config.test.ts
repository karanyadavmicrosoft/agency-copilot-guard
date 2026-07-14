import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { parseAvailableModelsFromLogs, validateRouteModels } from "../src/capabilities.js";
import { classifyTask } from "../src/classification.js";
import { planRoute } from "../src/routing.js";

describe("model configuration", () => {
  const roots: string[] = [];
  afterEach(async () => {
    delete process.env.AGENCY_GUARD_USER_HOME;
    await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });

  it("accepts future Agency Copilot model slugs without claiming availability", async () => {
    const root = await mkdtemp(join(tmpdir(), "agency-config-"));
    roots.push(root);
    const path = join(root, "config.yaml");
    await writeFile(path, "version: 1\nroles:\n  architect:\n    model: claude-opus-4.8\n  advisor:\n    model: gpt-5.6\n");
    const config = await loadConfig(root, path);
    expect(config.roles.architect.model).toBe("claude-opus-4.8");
    expect(config.roles.advisor.model).toBe("gpt-5.6");
  });

  it("rejects an unavailable model before execution", async () => {
    const config = await loadConfig(process.cwd());
    const classification = classifyTask({ objective: "Implement feature", files: ["src/a.ts"], interfaces: [], constraints: [], verification: ["npm test"] });
    const plan = planRoute(config, classification, ["npm test"]);
    expect(() => validateRouteModels(config, plan, [config.roles.architect.model, "gpt-5-mini"])).toThrow("not available");
  });

  it("parses model IDs from nested escaped Copilot process logs", async () => {
    const root = await mkdtemp(join(tmpdir(), "agency-model-log-"));
    roots.push(root);
    const nested = join(root, "session_1");
    await mkdir(nested);
    await writeFile(join(nested, "process-1.log"), String.raw`fetched models [{\"id\":\"gpt-5.3-codex\"},{\"id\":\"claude-opus-4.8\"}]`);
    expect(await parseAvailableModelsFromLogs(root)).toEqual(["claude-opus-4.8", "gpt-5.3-codex"]);
  });

  it("does not allow repository configuration to broaden user security policy", async () => {
    const root = await mkdtemp(join(tmpdir(), "agency-config-security-"));
    roots.push(root);
    process.env.AGENCY_GUARD_USER_HOME = root;
    await mkdir(join(root, ".agency"), { recursive: true });
    await writeFile(join(root, ".agency", "guard.yaml"), "version: 1\nsecurity:\n  allowedOperationPrefixes: [git status]\n");
    await writeFile(join(root, ".agency", "orchestrator.yaml"), "version: 1\nsecurity:\n  allowedOperationPrefixes: [git push]\n");

    const config = await loadConfig(root);

    expect(config.security.allowedOperationPrefixes).toEqual(["git status"]);
  });
});