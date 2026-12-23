import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { excerpts, foldedLines, revealLines } from "./excerpts";

const text = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");
const make = (doc = text(30)) => EditorState.create({ doc, extensions: excerpts([{ from: 10, to: 10 }]) });
const start = (s: EditorState, line: number) => s.doc.line(line).from;

describe("excerpts", () => {
  it("folds everything else, also when the text comes later", () => {
    const want = [{ from: 1, to: 7 }, { from: 13, to: 30 }];
    expect(foldedLines(make())).toEqual(want);
    const late = make("").update({ changes: { from: 0, insert: text(30) } }).state;
    expect(foldedLines(late)).toEqual(want);
  });

  it("moves with edits above", () => {
    const s = make();
    const next = s.update({ changes: { from: start(s, 9), insert: "a\nb\n" }, userEvent: "input.type" }).state;
    expect(foldedLines(next)).toEqual([{ from: 1, to: 7 }, { from: 15, to: 32 }]);
  });

  it("never deletes what it hides", () => {
    const s = make();
    const backspace = s.update({ changes: { from: start(s, 8) - 1, to: start(s, 8) }, userEvent: "delete.backward" }).state;
    expect(backspace.doc.eq(s.doc)).toBe(true);
    const all = s.update({ changes: { from: 0, to: s.doc.length }, userEvent: "delete.selection" }).state;
    expect(all.doc.lines).toBeGreaterThan(24);
    expect(all.doc.toString()).toContain("line 7\n");
    expect(all.doc.toString()).toContain("\nline 13");
    expect(all.doc.toString()).not.toContain("line 10");
  });

  it("lets edits from elsewhere through", () => {
    const s = make();
    const next = s.update({ changes: { from: start(s, 2), to: start(s, 4) } }).state;
    expect(next.doc.lines).toBe(28);
    expect(foldedLines(next)[0]).toEqual({ from: 1, to: 5 });
    expect(s.update({ changes: { from: 0, to: s.doc.length, insert: "x" } }).state.doc.toString()).toBe("x");
  });

  it("typing at the edge of a fold stays outside it", () => {
    const s = make();
    const next = s.update({ changes: { from: s.doc.line(12).to, insert: "\nmore" }, userEvent: "input.type" }).state;
    expect(next.doc.line(13).text).toBe("more");
    expect(foldedLines(next)[1]).toEqual({ from: 14, to: 31 });
  });

  it("opens a part or all of a fold", () => {
    let s = make();
    s = s.update({ effects: revealLines(start(s, 13), s.doc.line(15).to) }).state;
    expect(foldedLines(s)[1]).toEqual({ from: 16, to: 30 });
    s = s.update({ effects: revealLines(0, s.doc.line(7).to) }).state;
    expect(foldedLines(s)).toEqual([{ from: 16, to: 30 }]);
  });

  it("opens when a jump lands inside, and is stepped over by the cursor", () => {
    const s = make();
    expect(foldedLines(s.update({ selection: { anchor: start(s, 20) } }).state)).toEqual([{ from: 1, to: 7 }]);
    const from = s.update({ selection: { anchor: start(s, 8) } }).state;
    const up = from.update({ selection: { anchor: start(s, 7) }, userEvent: "select" }).state;
    expect(foldedLines(up)).toHaveLength(2);
    expect(up.selection.main.head).toBe(start(s, 8));
  });
});
