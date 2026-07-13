import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { PRESET_NAMES, ROLE_NAMES, type OrchestratorConfig } from "./types.js";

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
  preset: z.enum(PRESET_NAMES).default("balanced"),
  copilotMaxAiCredits: z.number().int().min(30).optional(),
  roles: z.object(rolesShape),
  verification: z.array(z.string().min(1)).default([]),
  adaptive: z.object({
    maxRepairAttempts: z.number().int().min(0).max(3).default(1),
    reviewChangedFiles: z.number().int().positive().default(4),
    reviewChangedLines: z.number().int().positive().default(200),
    approvalTtlMinutes: z.number().int().positive().max(1440).default(30),
    lockStaleMinutes: z.number().int().positive().max(1440).default(60),
  }),
  security: z.object({
    verificationTimeoutSeconds: z.number().int().positive().max(3600).default(600),
    allowedVerificationExecutables: z.array(z.string().min(1)).default([
      "npm", "npx", "pnpm", "yarn", "node", "git", "dotnet", "cargo", "go", "pytest", "python", "mvn", "gradle", "gradlew", "gradlew.bat",
    ]),
    allowedOperationPrefixes: z.array(z.string().min(1)).default([
      "git status", "git push", "git pull --ff-only", "git fetch", "git branch", "git tag", "git log", "git diff",
      "npm test", "npm run", "pnpm test", "pnpm run", "yarn test", "yarn run",
    ]),
    forbiddenOperationArguments: z.array(z.string().min(1)).default([
      "--force", "--force-with-lease", "--delete", "reset --hard", "clean -f", "branch -D",
    ]),
  }),
});

export const DEFAULT_CONFIG: OrchestratorConfig = {
  version: 1,
  mode: "policy",
  preset: "balanced",
  roles: {
    architect: { model: "claude-opus-4.5", permission: "read-only" },
    explore: { model: "gpt-5-mini", permission: "read-only", maxAiCredits: 30 },
    mechanical: { model: "gpt-5-mini", permission: "workspace-write", maxAiCredits: 30 },
    implement: { model: "gpt-5.2-codex", permission: "workspace-write", maxAiCredits: 30 },
    repair: { model: "gpt-5.2-codex", permission: "workspace-write", maxAiCredits: 30 },
    implementAlt: { model: "gemini-3-pro-preview", permission: "workspace-write", maxAiCredits: 30 },
    advisor: { model: "claude-opus-4.5", permission: "read-only", maxAiCredits: 30 },
    review: { model: "claude-sonnet-4.5", permission: "read-only", maxAiCredits: 30 },
  },
  verification: [],
  adaptive: {
    maxRepairAttempts: 1,
    reviewChangedFiles: 4,
    reviewChangedLines: 200,
    approvalTtlMinutes: 30,
    lockStaleMinutes: 60,
  },
  security: {
    verificationTimeoutSeconds: 600,
    allowedVerificationExecutables: [
      "npm", "npx", "pnpm", "yarn", "node", "git", "dotnet", "cargo", "go", "pytest", "python", "mvn", "gradle", "gradlew", "gradlew.bat",
    ],
    allowedOperationPrefixes: [
      "git status", "git push", "git pull --ff-only", "git fetch", "git branch", "git tag", "git log", "git diff",
      "npm test", "npm run", "pnpm test", "pnpm run", "yarn test", "yarn run",
    ],
    forbiddenOperationArguments: ["--force", "--force-with-lease", "--delete", "reset --hard", "clean -f", "branch -D"],
  },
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
  return configSchema.parse({
    ...base,
    ...value,
    roles,
    adaptive: { ...base.adaptive, ...((value.adaptive ?? {}) as object) },
    security: { ...base.security, ...((value.security ?? {}) as object) },
  });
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