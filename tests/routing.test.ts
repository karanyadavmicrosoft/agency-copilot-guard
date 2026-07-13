import { describe, expect, it } from "vitest";
import { classifyTask } from "../src/classification.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { planRoute } from "../src/routing.js";

describe("planRoute", () => {
  it("collapses a tiny mechanical task to one always-on worker", () => {
    const classification = classifyTask({
      objective: "Fix a typo in the documentation",
      files: ["README.md"],
      interfaces: [],
      constraints: [],
      verification: ["git diff --check"],
    });
    const plan = planRoute(DEFAULT_CONFIG, classification);
    expect(classification).toMatchObject({ risk: "tiny", category: "mechanical" });
    expect(plan.steps.filter((step) => step.condition === "always").map((step) => step.role)).toEqual(["mechanical"]);
    expect(plan.steps[0]?.executor).toBe("agency-copilot");
    expect(plan.reviewPolicy).toBe("conditional");
    expect(plan.raceImplementations).toBe(false);
  });

  it("escalates security work to advice, a race, verification, and review", () => {
    const classification = classifyTask({
      objective: "Change authentication permissions and migrate the credential schema",
      files: ["src/auth/permissions.ts", "migrations/credential.sql"],
      interfaces: ["Public authentication API"],
      constraints: [],
      verification: ["npm test"],
    });
    const plan = planRoute(DEFAULT_CONFIG, classification);
    expect(classification.risk).toBe("critical");
    expect(plan.requiresApproval).toBe(true);
    expect(plan.raceImplementations).toBe(true);
    expect(plan.steps.map((step) => step.role)).toContain("advisor");
    expect(plan.reviewPolicy).toBe("always");
  });

  it("honors an explicit user risk override", () => {
    const classification = classifyTask({ objective: "Rename a file", files: ["a.ts"], interfaces: [], constraints: [], verification: [] }, "high");
    expect(classification).toMatchObject({ risk: "high", source: "user-override" });
  });

  it("routes exact repository operations deterministically with no model", () => {
    const spec = { objective: "Run git status", files: [], interfaces: [], constraints: [], verification: ["git status --short"], operations: ["git status --short"] };
    const plan = planRoute(DEFAULT_CONFIG, classifyTask(spec), spec.verification);
    expect(plan.steps).toEqual([expect.objectContaining({ role: "operation", executor: "deterministic" })]);
    expect(plan.steps[0]).not.toHaveProperty("model");
    expect(plan.verification).toEqual(["git status --short"]);
  });
});