const purposes = {
    architect: "Own requirements, decomposition, routing, and final acceptance",
    explore: "Gather read-only evidence and identify the controlling code path",
    mechanical: "Perform a tightly specified mechanical edit with a low-cost model",
    implement: "Implement the complete specification in an isolated worktree",
    repair: "Repair a candidate only after deterministic evidence shows a defect",
    implementAlt: "Produce an independent implementation in a separate isolated worktree",
    advisor: "Give a read-only verdict at a commitment boundary",
    review: "Review the diff independently for defects and missing coverage",
};
export function planRoute(config, classification, verification = config.verification) {
    const { risk, category } = classification;
    const preset = config.preset;
    const runExplore = preset === "assurance" || preset === "critical" || risk === "high" || risk === "critical";
    const runAdvisor = preset === "critical" || risk === "critical" || (risk === "high" && preset !== "economy" && preset !== "guarded-auto");
    const raceImplementations = preset === "critical" || risk === "critical";
    const reviewPolicy = preset === "economy"
        ? (risk === "high" || risk === "critical" ? "conditional" : "never")
        : preset === "guarded-auto"
            ? (risk === "high" || risk === "critical" ? "always" : "conditional")
            : preset === "assurance" || preset === "critical" || risk === "high" || risk === "critical"
                ? "always"
                : "conditional";
    const implementationRole = category === "mechanical" ? "mechanical" : "implement";
    const roles = [];
    if (runExplore)
        roles.push({ role: "explore", condition: "always" });
    if (runAdvisor)
        roles.push({ role: "advisor", condition: "always" });
    if (category !== "operation")
        roles.push({ role: implementationRole, condition: "always" });
    if (category !== "operation") {
        if (raceImplementations)
            roles.push({ role: "implementAlt", condition: "always" });
        if (config.adaptive.maxRepairAttempts > 0)
            roles.push({ role: "repair", condition: "on-failure" });
        if (reviewPolicy !== "never")
            roles.push({ role: "review", condition: reviewPolicy === "always" ? "always" : "if-needed" });
    }
    return {
        risk,
        preset,
        classification,
        requiresApproval: config.mode === "manual" || risk === "critical",
        raceImplementations: category === "operation" ? false : raceImplementations,
        reviewPolicy: category === "operation" ? "never" : reviewPolicy,
        runExplore,
        runAdvisor,
        maxRepairAttempts: config.adaptive.maxRepairAttempts,
        steps: category === "operation" ? [{
                role: "operation",
                executor: "deterministic",
                condition: "always",
                permission: "workspace-write",
                purpose: "Execute exact approved allowlisted commands without a model",
            }] : roles.map(({ role, condition }) => ({
            role,
            executor: "agency-copilot",
            condition,
            model: config.roles[role].model,
            permission: config.roles[role].permission,
            purpose: purposes[role],
        })),
        verification,
    };
}
//# sourceMappingURL=routing.js.map