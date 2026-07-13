export const ROLE_NAMES = ["architect", "explore", "implement", "implementAlt", "advisor", "review"] as const;
export type RoleName = (typeof ROLE_NAMES)[number];
export type Engine = "copilot";
export type Permission = "read-only" | "workspace-write";
export type Risk = "routine" | "high" | "critical";

export interface RoleConfig {
  model: string;
  permission: Permission;
  timeoutSeconds?: number | undefined;
  maxAiCredits?: number | undefined;
}

export interface OrchestratorConfig {
  version: 1;
  mode: "policy" | "manual";
  copilotMaxAiCredits?: number | undefined;
  roles: Record<RoleName, RoleConfig>;
  verification: string[];
}

export interface Capability {
  engine: Engine;
  available: boolean;
  executable?: string;
  version?: string;
  models?: string[];
  error?: string;
}

export interface RouteStep {
  role: RoleName;
  model: string;
  permission: Permission;
  purpose: string;
}

export interface RoutePlan {
  risk: Risk;
  requiresApproval: boolean;
  raceImplementations: boolean;
  steps: RouteStep[];
  verification: string[];
}

export interface WorkerUsage {
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  cacheReadTokens?: number | undefined;
  cacheWriteTokens?: number | undefined;
  reasoningTokens?: number | undefined;
  totalNanoAiu?: number | undefined;
  premiumRequests?: number | undefined;
  durationMs?: number | undefined;
}

export interface WorkerResult {
  status: "complete" | "failed" | "timeout" | "unavailable";
  engine: "copilot";
  model: string;
  exitCode: number | null;
  output: string;
  stderr: string;
  usage?: WorkerUsage | undefined;
  command: string[];
}

export interface TaskSpec {
  objective: string;
  files: string[];
  interfaces: string[];
  constraints: string[];
  verification: string[];
}

export interface VerificationResult {
  command: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  passed: boolean;
  durationMs: number;
}

export interface ReviewVerdict {
  verdict: "pass" | "fail";
  summary: string;
  findings: string[];
}

export interface CandidateRecord {
  id: string;
  role: "implement" | "implementAlt";
  patchPath: string;
  patchSummary: string;
  worker: WorkerResult;
  verification: VerificationResult[];
  reviewWorker?: WorkerResult | undefined;
  review?: ReviewVerdict | undefined;
}

export interface RunRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: "prepared" | "executing" | "completed" | "failed" | "applied";
  repository: RepositoryStateSnapshot;
  risk: Risk;
  spec: TaskSpec;
  config: OrchestratorConfig;
  plan: RoutePlan;
  approvalHash: string;
  evidence?: WorkerResult | undefined;
  advice?: WorkerResult | undefined;
  candidates: CandidateRecord[];
  selectedCandidateId?: string | undefined;
  error?: string | undefined;
}

export interface RepositoryStateSnapshot {
  root: string;
  head: string;
  branch: string;
}