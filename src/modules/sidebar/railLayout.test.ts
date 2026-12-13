import { describe, expect, it } from "vitest";
import { fitRailViews } from "./railLayout";

const views = Array.from({ length: 10 }, (_, i) => i);

describe("fitRailViews", () => {
  it("shows everything when there is room, or before measuring", () => {
    expect(fitRailViews(views, 0, 3).overflow).toEqual([]);
    expect(fitRailViews(views, 1000, 3).overflow).toEqual([]);
  });

  it("moves what doesn't fit behind More, which takes a slot", () => {
    // (400 - 24) / 40 = 9 slots, minus 3 tools = 6: five views and More.
    const { visible, overflow } = fitRailViews(views, 400, 3);
    expect(visible).toEqual([0, 1, 2, 3, 4]);
    expect(overflow).toEqual([5, 6, 7, 8, 9]);
  });

  it("always keeps at least one view", () => {
    expect(fitRailViews(views, 100, 3).visible).toEqual([0]);
  });
});
