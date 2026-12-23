import { expect, it } from "vitest";
import { failureExcerpt, issueBranch, issueText, reviewText, THREADS_QUERY } from "./text";

it("writes an issue with its comments", () => {
  const i = issueText(JSON.stringify({ number: 12, title: "Crash on save", body: "Steps…", url: "u", labels: [{ name: "bug" }], comments: [{ author: { login: "ann" }, body: "me too" }, { author: null, body: " " }] }))!;
  expect(i.text).toBe("#12 Crash on save\nu\nLabels: bug\n\nSteps…\n\nComments:\n\n@ann: me too");
  expect(issueBranch(12, "Crash on save: can't write!")).toMatch(/^issue-12-crash-on-save-can/);
  expect(issueText("nope")).toBeNull();
});

it("keeps only unresolved threads and real summaries", () => {
  const node = (isResolved: boolean, body: string) => ({ isResolved, path: "a.ts", line: 3, comments: { nodes: [{ author: { login: "bo" }, body, diffHunk: "@@\n+x" }] } });
  const r = reviewText(JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: [node(false, "rename this"), node(true, "done")] }, reviews: { nodes: [{ author: { login: "bo" }, state: "CHANGES_REQUESTED", body: "Close!" }, { state: "COMMENTED", body: "" }] } } } } }))!;
  expect(r.count).toBe(2);
  expect(r.text).toContain("1. a.ts:3\n```diff\n@@\n+x\n```\n@bo: rename this");
  expect(r.text).toContain("@bo (changes requested): Close!");
  expect(r.text).not.toContain("done");
  expect(THREADS_QUERY).not.toContain('"');
});

it("keeps the errors of a long log", () => {
  const log = [...Array.from({ length: 3000 }, (_, i) => `line ${i}`), "ERROR: boom", ...Array.from({ length: 3000 }, (_, i) => `after ${i}`)].join("\n");
  const e = failureExcerpt(log, 5_000);
  expect(e).toContain("ERROR: boom");
  expect(e).toContain("after 2999");
  expect(e.length).toBeLessThan(5_100);
});
