import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { lineHunks } from "@/modules/editor/lib/textTools/lineChanges";
import { moveSpan, toHunk, toSpan, without } from "./aiEditsView";

const setup = (base: string, now: string) => {
  const state = EditorState.create({ doc: now });
  return { state, spans: lineHunks(base, now).map((h) => toSpan(state, h)) };
};

describe("AI edits in the editor", () => {
  it("leave the text from before the AI when taken out", () => {
    for (const [base, now] of [["a\nb\nc", "A\nb\nc\nd"], ["a\nb\nc\n", "b\nc\n"], ["a\nb", "a"], ["a", "x\ny\nz"], ["a\nb\nc\nd", "a\nnew\nb\nd"]]) {
      const { state, spans } = setup(base, now);
      expect(without(state, spans), now).toBe(base);
    }
  });

  it("don't take what the user typed with them", () => {
    const { state, spans } = setup("one\ntwo\nthree\nfour", "one\nTWO\nthree\n");
    const tr = state.update({ changes: [{ from: 0, insert: "mine\n" }, { from: state.doc.line(3).to, insert: "!" }] });
    const moved = spans.map((s) => moveSpan(s, tr.changes));
    expect(toHunk(tr.state, moved[0])).toEqual({ from: 3, to: 3, old: ["two"] });
    expect(without(tr.state, moved)).toBe("mine\none\ntwo\nthree!\nfour");
  });
});
