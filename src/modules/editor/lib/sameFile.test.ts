import { EditorState, type Transaction } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { fromDisk } from "./externalFormat";
import { passToTwins } from "./sameFile";

/** Just enough of an editor: a state that takes transactions. */
const editor = (doc: string) => {
  const v = { state: EditorState.create({ doc }), got: 0, dispatch: (spec: Parameters<EditorState["update"]>[0]) => ((v.got += 1), (v.state = v.state.update(spec).state)) };
  return v;
};
const update = (tr: Transaction) => ({ docChanged: tr.docChanged, transactions: [tr], startState: tr.startState, state: tr.state, changes: tr.changes }) as unknown as ViewUpdate;
const pass = (tr: Transaction, twins: ReturnType<typeof editor>[]) => passToTwins(update(tr), twins as unknown as EditorView[]);

describe("passToTwins", () => {
  it("types the same into the other editor", () => {
    const a = editor("one");
    const b = editor("one");
    pass(a.state.update({ changes: { from: 3, insert: "!" } }), [b]);
    expect(b.state.doc.toString()).toBe("one!");
  });

  it("leaves an editor with other text alone, and disk changes to each editor", () => {
    const a = editor("one");
    const other = editor("two");
    const same = editor("one");
    pass(a.state.update({ changes: { from: 0, insert: "x" } }), [other]);
    pass(a.state.update({ changes: { from: 0, insert: "x" }, annotations: fromDisk.of(true) }), [same]);
    pass(a.state.update({ selection: { anchor: 1 } }), [same]);
    expect([other.got, same.got]).toEqual([0, 0]);
  });
});
