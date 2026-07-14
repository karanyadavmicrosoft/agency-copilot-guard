import { describe, expect, it } from "vitest";
import { renderImplementationPrompt } from "../src/prompts.js";

describe("implementation prompt", () => {
  it("is compact, deterministic, and includes only supplied task context", () => {
    const prompt = renderImplementationPrompt({
      objective: "Fix duplicate handling",
      files: ["src/sort.ts"],
      interfaces: ["sort(values) -> values"],
      constraints: ["Do not modify tests"],
      verification: ["npm test"],
    });
    expect(prompt).toBe([
      "Implement this task completely in the current isolated Git worktree. Do not commit.",
      "Objective: Fix duplicate handling",
      "Allowed files: src/sort.ts",
      "Interfaces: sort(values) -> values",
      "Constraints: Do not modify tests",
      "Verify: npm test",
      "Before finishing, run the verification commands and git diff HEAD --check. Do not edit tests unless they are explicitly listed as allowed files.",
    ].join("\n"));
  });
});