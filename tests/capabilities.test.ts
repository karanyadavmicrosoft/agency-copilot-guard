import { describe, expect, it } from "vitest";
import { readUsableModelCache } from "../src/capabilities.js";

describe("model catalog cache", () => {
  const now = Date.parse("2026-07-14T00:00:00.000Z");

  it("accepts a non-empty catalog within the requested maximum age", () => {
    expect(readUsableModelCache({
      fetchedAt: "2026-07-13T23:30:00.000Z",
      models: ["gpt-5.4-mini"],
    }, 60 * 60_000, now)).toEqual(["gpt-5.4-mini"]);
  });

  it("rejects expired, empty, and malformed catalogs", () => {
    expect(readUsableModelCache({
      fetchedAt: "2026-07-13T22:00:00.000Z",
      models: ["gpt-5.4-mini"],
    }, 60 * 60_000, now)).toBeUndefined();
    expect(readUsableModelCache({ fetchedAt: "2026-07-13T23:30:00.000Z", models: [] }, 60 * 60_000, now)).toBeUndefined();
    expect(readUsableModelCache({ fetchedAt: "invalid", models: ["gpt-5.4-mini"] }, 60 * 60_000, now)).toBeUndefined();
  });
});