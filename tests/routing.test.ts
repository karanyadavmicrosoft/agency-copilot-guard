import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.js";
import { planRoute } from "../src/routing.js";

describe("planRoute", () => {
  it("uses the economical route for routine work", () => {
    const plan = planRoute(DEFAULT_CONFIG, "routine");
    expect(plan.steps.map((step) => step.role)).toEqual(["explore", "implement", "review"]);
    expect(plan.raceImplementations).toBe(false);
  });

  it("requires approval and a race for critical work", () => {
    const plan = planRoute(DEFAULT_CONFIG, "critical");
    expect(plan.requiresApproval).toBe(true);
    expect(plan.raceImplementations).toBe(true);
    expect(plan.steps.map((step) => step.role)).toContain("advisor");
  });
});