import { describe, expect, it } from "vitest";
import { type FixItem, orderFixes } from "@/modules/editor/lib/quickFix";
import { groupOf, touching } from "./codeActions";

const d = (l1: number, c1: number, l2: number, c2: number) => ({ message: `${l1}`, range: { start: { line: l1, character: c1 }, end: { line: l2, character: c2 } } });
const fix = (title: string, x: Partial<FixItem> = {}): FixItem => ({ title, group: "Fix", run: () => {}, ...x });

describe("quick fixes", () => {
  it("sends the server the messages at the cursor", () => {
    const at = { line: 2, character: 4 };
    expect(touching([d(1, 0, 1, 9), d(2, 0, 2, 4), d(2, 4, 2, 8), d(2, 5, 2, 8), d(1, 0, 3, 0)], { start: at, end: at }).map((x) => x.range.end.line)).toEqual([2, 2, 3]);
  });
  it("puts the suggested fix first, refactorings after, and repeats once", () => {
    const out = orderFixes([fix("Extract", { group: groupOf("refactor.extract") }), fix("Sort imports", { group: groupOf("source.organizeImports") }), fix("Later"), fix("Import x", { preferred: true }), fix("Later")]);
    expect(out.map((x) => x.title)).toEqual(["Import x", "Later", "Extract", "Sort imports"]);
  });
});
