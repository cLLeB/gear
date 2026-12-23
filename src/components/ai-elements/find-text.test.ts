import { expect, it } from "vitest";
import { matchesIn } from "./find-text";

it("finds matches across pieces, whatever their case", () => {
  expect(matchesIn(["Use the ", "Retry", " helper"], "the retry h")).toEqual([{ from: [0, 4], to: [2, 2] }]);
  expect(matchesIn(["aa", "a"], "a")).toEqual([
    { from: [0, 0], to: [0, 1] },
    { from: [0, 1], to: [0, 2] },
    { from: [1, 0], to: [1, 1] },
  ]);
  expect(matchesIn(["", "ab"], "ab")).toEqual([{ from: [1, 0], to: [1, 2] }]);
  expect(matchesIn(["x"], "")).toEqual([]);
});
