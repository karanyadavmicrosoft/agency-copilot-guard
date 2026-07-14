export declare const ROLE_NAMES: readonly ["architect", "explore", "mechanical", "implement", "repair", "implementAlt", "advisor", "review"];
export type RoleName = (typeof ROLE_NAMES)[number];
export type Engine = "copilot";
export type Permission = "read-only" | "workspace-write";
export declare const PRESET_NAMES: readonly ["economy", "guarded-auto", "balanced", "assurance", "critical", "manual"];
export type PresetName = (typeof PRESET_NAMES)[number];
export type Risk = "tiny" | "routine" | "high" | "critical";
export type TaskCategory = "operation" | "mechanical" | "implementation" | "architecture";
export interface RoleConfig {
    model: string;
    permission: Permission;
    timeoutSeconds?: number | undefined;
    maxAiCredits?: number | undefined;
}
export interface OrchestratorConfig {
    version: 1;
    mode: "policy" | "manual";
    preset: PresetName;
    copilotMaxAiCredits?: number | undefined;
    roles: Record<RoleName, RoleConfig>;
    verification: string[];
    adaptive: {
        maxRepairAttempts: number;
        reviewChangedFiles: number;
        reviewChangedLines: number;
        approvalTtlMinutes: number;
        lockStaleMinutes: number;
    };
    security: {
        verificationTimeoutSeconds: number;
        allowedVerificationExecutables: string[];
        allowedOperationPrefixes: string[];
        forbiddenOperationArguments: string[];
    };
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
    role: RoleName | "operation";
    executor: "agency-copilot" | "deterministic";
    model?: string | undefined;
    permission: Permission;
    purpose: string;
    condition: "always" | "if-needed" | "on-failure";
}
export interface RoutePlan {
    risk: Risk;
    preset: PresetName;
    classification: TaskClassification;
    requiresApproval: boolean;
    raceImplementations: boolean;
    reviewPolicy: "never" | "conditional" | "always";
    runExplore: boolean;
    runAdvisor: boolean;
    maxRepairAttempts: number;
    steps: RouteStep[];
    verification: string[];
}
export interface TaskClassification {
    risk: Risk;
    category: TaskCategory;
    score: number;
    signals: string[];
    source: "deterministic" | "user-override";
}
export interface WorkerUsage {
    resolvedModel?: string | undefined;
    aiCredits?: number | undefined;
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
    status: "complete" | "failed" | "timeout" | "cancelled" | "unavailable";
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
    operations?: string[] | undefined;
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
    role: "mechanical" | "implement" | "implementAlt";
    patchPath: string;
    patchSummary: string;
    patchMetrics: PatchMetrics;
    worker: WorkerResult;
    verification: VerificationResult[];
    reviewRequired: boolean;
    escalationReasons: string[];
    repairWorkers: WorkerResult[];
    guards: GuardReport;
    reviewWorker?: WorkerResult | undefined;
    review?: ReviewVerdict | undefined;
}
export interface PatchMetrics {
    filesChanged: number;
    linesAdded: number;
    linesDeleted: number;
    changedFiles: string[];
}
export interface GuardReport {
    revertedOutOfScopeFiles: string[];
    hygieneIssuesBefore: string[];
    hygieneFixedFiles: string[];
    hygieneIssuesAfter: string[];
}
export interface RunRecord {
    id: string;
    createdAt: string;
    updatedAt: string;
    status: "prepared" | "executing" | "completed" | "failed" | "applied";
    repository: RepositoryStateSnapshot;
    risk: Risk;
    preset: PresetName;
    classification: TaskClassification;
    spec: TaskSpec;
    config: OrchestratorConfig;
    plan: RoutePlan;
    evidence?: WorkerResult | undefined;
    advice?: WorkerResult | undefined;
    operationResults?: VerificationResult[] | undefined;
    operationVerification?: VerificationResult[] | undefined;
    candidates: CandidateRecord[];
    escalationCount: number;
    retryCount: number;
    cancelRequestedAt?: string | undefined;
    selectedCandidateId?: string | undefined;
    error?: string | undefined;
}
export interface RepositoryStateSnapshot {
    root: string;
    head: string;
    branch: string;
}
