import { beforeEach, expect, it } from "vitest";
import { linesFor } from "./reviewComments";
import { addComment, changeComment, clearReview, reviewText, useReview } from "./reviewStore";

beforeEach(clearReview);

it("writes the review file by file, from the top", () => {
  addComment({ path: "b.ts", from: 9, to: 9, code: "x()", text: "why?" });
  addComment({ path: "a.ts", from: 3, to: 4, code: "one\ntwo", text: "merge these" });
  addComment({ path: "b.ts", from: 2, to: 2, code: "y", text: "rename" });
  expect(reviewText(useReview.getState().comments)).toBe("# b.ts\n\nLine 2:\n> y\nrename\n\nLine 9:\n> x()\nwhy?\n\n# a.ts\n\nLines 3-4:\n> one\n> two\nmerge these");
});

it("changes a comment, and drops it when emptied", () => {
  addComment({ path: "a", from: 1, to: 1, code: "", text: "x" });
  const { id } = useReview.getState().comments[0];
  changeComment(id, " y ");
  expect(useReview.getState().comments[0].text).toBe("y");
  changeComment(id, " ");
  expect(useReview.getState().comments).toEqual([]);
});

it("is about the selected lines when the click is inside them", () => {
  expect(linesFor(4, { from: 3, to: 6 })).toEqual({ from: 3, to: 6 });
  expect(linesFor(9, { from: 3, to: 6 })).toEqual({ from: 9, to: 9 });
  expect(linesFor(2, null)).toEqual({ from: 2, to: 2 });
});
