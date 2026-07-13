import type { OrchestratorConfig, Risk, RoleName, RoutePlan } from "./types.js";

const purposes: Record<RoleName, string> = {
  architect: "Own requirements, decomposition, routing, and final acceptance",
  explore: "Gather read-only evidence and identify the controlling code path",
  implement: "Implement the complete specification in an isolated worktree",
  implementAlt: "Produce an independent implementation in a separate isolated worktree",
  advisor: "Give a read-only verdict at a commitment boundary",
  review: "Review the diff independently for defects and missing coverage",
};

export function planRoute(config: OrchestratorConfig, risk: Risk): RoutePlan {
  const roles: RoleName[] =
    risk === "routine"
      ? ["explore", "implement", "review"]
      : ["explore", "advisor", "implement", "review"];

  return {
    risk,
    requiresApproval: config.mode === "manual" || risk === "critical",
    raceImplementations: risk === "critical",
    steps: roles.map((role) => ({
      role,
      model: config.roles[role].model,
      permission: config.roles[role].permission,
      purpose: purposes[role],
    })),
    verification: config.verification,
  };
}