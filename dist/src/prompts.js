export function renderImplementationPrompt(spec) {
    const lines = [
        "Implement this task completely in the current isolated Git worktree. Do not commit.",
        `Objective: ${spec.objective}`,
    ];
    if (spec.files.length > 0)
        lines.push(`Allowed files: ${spec.files.join(", ")}`);
    if (spec.interfaces.length > 0)
        lines.push(`Interfaces: ${spec.interfaces.join("; ")}`);
    if (spec.constraints.length > 0)
        lines.push(`Constraints: ${spec.constraints.join("; ")}`);
    if (spec.verification.length > 0)
        lines.push(`Verify: ${spec.verification.join("; ")}`);
    lines.push("Before finishing, run the verification commands and git diff HEAD --check. Do not edit tests unless they are explicitly listed as allowed files.");
    return lines.join("\n");
}
//# sourceMappingURL=prompts.js.map