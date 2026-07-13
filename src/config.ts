import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { ROLE_NAMES, type OrchestratorConfig } from "./types.js";

const roleSchema = z.object({
  model: z.string().min(1),
  permission: z.enum(["read-only", "workspace-write"]),
  timeoutSeconds: z.number().int().positive().max(3600).optional(),
  maxAiCredits: z.number().int().min(30).optional(),
});

const rolesShape = Object.fromEntries(ROLE_NAMES.map((name) => [name, roleSchema])) as Record<
  (typeof ROLE_NAMES)[number],
  typeof roleSchema
>;

const configSchema = z.object({
  version: z.literal(1),
  mode: z.enum(["policy", "manual"]).default("policy"),
  copilotMaxAiCredits: z.number().int().min(30).optional(),
  roles: z.object(rolesShape),
  verification: z.array(z.string().min(1)).default([]),
});

export const DEFAULT_CONFIG: OrchestratorConfig = {
  version: 1,
  mode: "policy",
  roles: {
    architect: { model: "claude-opus-4.5", permission: "read-only" },
    explore: { model: "gpt-5-mini", permission: "read-only", maxAiCredits: 30 },
    implement: { model: "gpt-5.2-codex", permission: "workspace-write", maxAiCredits: 30 },
    implementAlt: { model: "gemini-3-pro-preview", permission: "workspace-write", maxAiCredits: 30 },
    advisor: { model: "claude-opus-4.5", permission: "read-only", maxAiCredits: 30 },
    review: { model: "claude-sonnet-4.5", permission: "read-only", maxAiCredits: 30 },
  },
  verification: [],
};

async function readYaml(path: string): Promise<unknown | undefined> {
  try {
    return parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function mergeConfig(base: OrchestratorConfig, overlay: unknown): OrchestratorConfig {
  if (!overlay) return base;
  const value = overlay as Record<string, unknown>;
  const roleOverlay = (value.roles ?? {}) as Record<string, Partial<OrchestratorConfig["roles"]["architect"]>>;
  const roles = Object.fromEntries(
    ROLE_NAMES.map((name) => [name, { ...base.roles[name], ...roleOverlay[name] }]),
  ) as OrchestratorConfig["roles"];
  return configSchema.parse({ ...base, ...value, roles });
}

export async function loadConfig(cwd: string, explicitPath?: string): Promise<OrchestratorConfig> {
  const userPath = join(homedir(), ".agency", "orchestrator.yaml");
  const repoPath = join(cwd, ".agency", "orchestrator.yaml");
  let config = DEFAULT_CONFIG;
  config = mergeConfig(config, await readYaml(userPath));
  config = mergeConfig(config, await readYaml(repoPath));
  if (explicitPath) config = mergeConfig(config, await readYaml(explicitPath));
  return config;
}