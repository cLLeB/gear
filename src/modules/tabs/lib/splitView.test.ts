import { describe, expect, it } from "vitest";
import { clampRatio, dropTarget, insetOf, placeOn, placeTab, resolveSplit, restoreSplit, saveSplit, type SplitView } from "./splitView";

const split: SplitView = { first: 1, second: 2, focus: "first", ratio: 0.5, dir: "row" };
const tabs = (...ids: number[]) => ids.map((id) => ({ id }));
const known = new Set([1, 2, 3]);

describe("resolveSplit", () => {
  it("moves the focus to the side whose tab became active", () => {
    expect(resolveSplit(split, 2, tabs(1, 2), known).shown).toEqual({ ...split, focus: "second" });
    expect(resolveSplit(split, 1, tabs(1, 2), known).shown).toBe(split);
  });

  it("shows another tab in the focused side", () => {
    expect(resolveSplit(split, 3, tabs(1, 2, 3), known).shown).toEqual({ ...split, first: 3 });
    expect(resolveSplit({ ...split, focus: "second" }, 3, tabs(1, 2, 3), known).shown).toMatchObject({ first: 1, second: 3 });
  });

  it("leaves the other side alone when one closes, whatever tab came next", () => {
    expect(resolveSplit(split, 3, tabs(2, 3), known)).toEqual({ split: null, shown: null, activate: 2 });
    expect(resolveSplit(split, 1, tabs(1, 3), known)).toEqual({ split: null, shown: null, activate: null });
  });

  it("keeps the side of a preview tab swapped for a new file", () => {
    expect(resolveSplit(split, 9, tabs(9, 2), known).shown).toMatchObject({ first: 9, second: 2 });
  });

  it("waits for a tab that is not rendered yet", () => {
    expect(resolveSplit({ ...split, second: 7 }, 1, tabs(1, 2), known)).toMatchObject({ split: { second: 7 }, shown: null });
  });

  it("is kept while another space is active", () => {
    expect(resolveSplit(split, 50, tabs(1, 2), known)).toEqual({ split, shown: null, activate: null });
  });

  it("ends when both sides are gone", () => {
    expect(resolveSplit(split, 3, tabs(3), known).split).toBeNull();
  });
});

describe("placing", () => {
  it("puts a tab on a side and keeps the size", () => {
    expect(placeOn({ ...split, ratio: 0.3 }, 3, "second", 1, "row")).toEqual({ first: 1, second: 3, focus: "second", ratio: 0.3, dir: "row" });
    expect(placeOn(null, 3, "first", 3, "row")).toBeNull();
  });

  it("shows the active tab alone without a split, and both with one", () => {
    expect(placeTab(1, 1, null)).toEqual({ visible: true });
    expect(placeTab(2, 1, null).visible).toBe(false);
    expect(placeTab(2, 1, split).visible).toBe(true);
    expect(placeTab(3, 1, split).visible).toBe(false);
  });

  it("leaves the gap between the sides", () => {
    expect(insetOf(split, "first")).toBe("0px calc(50% + 2.5px) 0px 0px");
    expect(insetOf(split, "second")).toBe("0px 0px 0px calc(50% + 2.5px)");
    expect(insetOf({ ratio: 0.5, dir: "col" }, "second", 20)).toBe("calc(50% + 22.5px) 0px 0px 0px");
  });

  it("picks the nearest half for a dropped tab", () => {
    expect(dropTarget(0.9, 0.5)).toEqual({ side: "second", dir: "row" });
    expect(dropTarget(0.1, 0.5)).toEqual({ side: "first", dir: "row" });
    expect(dropTarget(0.5, 0.95)).toEqual({ side: "second", dir: "col" });
    expect(dropTarget(0.4, 0.05)).toEqual({ side: "first", dir: "col" });
  });
});

describe("saving", () => {
  it("survives new ids", () => {
    const saved = saveSplit(split, [5, 1, 2]);
    expect(saved).toMatchObject({ first: 1, second: 2 });
    expect(restoreSplit(saved, [10, 11, 12])).toMatchObject({ first: 11, second: 12, ratio: 0.5 });
  });

  it("is dropped when a side can't be saved or restored", () => {
    expect(saveSplit(split, [1])).toBeUndefined();
    expect(restoreSplit({ ...split, first: 0, second: 9 }, [10, 11])).toBeNull();
    expect(restoreSplit(undefined, [1])).toBeNull();
  });

  it("keeps both sides usable", () => {
    expect(clampRatio(0)).toBe(0.15);
    expect(clampRatio(2)).toBe(0.85);
    expect(clampRatio(Number.NaN)).toBe(0.5);
  });
});
