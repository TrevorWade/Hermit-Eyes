import { describe, expect, it } from "vitest";
import { shouldMarkCompleted } from "../DirectVideoStage";

describe("shouldMarkCompleted", () => {
  it("does not complete a 1.6s clip at 0.2s", () => {
    expect(shouldMarkCompleted(0.2, 1.6)).toBe(false);
  });

  it("completes a 1.6s clip at 1.4s", () => {
    expect(shouldMarkCompleted(1.4, 1.6)).toBe(true);
  });

  it("uses 85% threshold for clips up to 3s (e.g. 2.9s)", () => {
    expect(shouldMarkCompleted(2.4, 2.9)).toBe(false);
    expect(shouldMarkCompleted(2.5, 2.9)).toBe(true);
  });

  it("completes a 10s clip at 8.6s and not at 8.4s", () => {
    expect(shouldMarkCompleted(8.4, 10)).toBe(false);
    expect(shouldMarkCompleted(8.6, 10)).toBe(true);
  });

  it("returns false for invalid durations", () => {
    expect(shouldMarkCompleted(1, 0)).toBe(false);
    expect(shouldMarkCompleted(1, -2)).toBe(false);
    expect(shouldMarkCompleted(1, Number.NaN)).toBe(false);
  });
});
