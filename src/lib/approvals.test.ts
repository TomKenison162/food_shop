import { describe, expect, it } from "vitest";
import { unseenMealIds } from "./approvals";

describe("unseenMealIds", () => {
  it("returns catalogue meals the person hasn't approved or rejected", () => {
    expect(unseenMealIds([1, 2, 3, 4, 5], [1, 3], [4])).toEqual([2, 5]);
  });

  it("never brings back a meal they swiped left on", () => {
    expect(unseenMealIds([1, 2], [], [1, 2])).toEqual([]);
  });

  it("adds nothing on a second pass, so re-running the seed is safe", () => {
    const first = unseenMealIds([1, 2, 3], [1], []);
    expect(unseenMealIds([1, 2, 3], [1, ...first], [])).toEqual([]);
  });

  it("keeps catalogue order and drops duplicates", () => {
    expect(unseenMealIds([3, 1, 3, 2], [], [])).toEqual([3, 1, 2]);
  });
});
