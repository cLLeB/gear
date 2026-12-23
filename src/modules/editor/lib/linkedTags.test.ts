import { history, undo } from "@codemirror/commands";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState, type Extension, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { linkedTags, tagPairAt } from "./linkedTags";

const jsx = javascript({ jsx: true, typescript: true });

/** `|` is the cursor. */
function editor(text: string, lang: Extension) {
  const at = text.indexOf("|");
  let state = EditorState.create({ doc: text.replace("|", ""), extensions: [lang, linkedTags(), history()] });
  const run = (spec: TransactionSpec) => {
    state = state.update(spec).state;
    ensureSyntaxTree(state, state.doc.length, 1000);
  };
  ensureSyntaxTree(state, state.doc.length, 1000);
  run({ selection: { anchor: at } });
  return {
    type: (t: string) => [...t].forEach((c) => run({ ...state.replaceSelection(c), userEvent: "input.type" })),
    back: (n = 1) => {
      for (; n > 0; n--) {
        const { head } = state.selection.main;
        run({ changes: { from: head - 1, to: head }, userEvent: "delete.backward" });
      }
    },
    replace: (from: number, to: number, insert: string) => run({ changes: { from, to, insert } }),
    undo: () => undo({ state, dispatch: (tr) => void (state = tr.state) }),
    get text() {
      const { head } = state.selection.main;
      return `${state.sliceDoc(0, head)}|${state.sliceDoc(head)}`;
    },
  };
}

describe("tags edited together", () => {
  it("follow each other both ways, through an empty name", () => {
    for (const lang of [html(), jsx]) {
      const e = editor("<div|><b>x</b></div>", lang);
      e.back(3);
      expect(e.text).toBe("<|><b>x</b></>");
      e.type("section");
      expect(e.text).toBe("<section|><b>x</b></section>");
      const f = editor("<p><b>x</b|></p>", lang);
      f.back();
      f.type("em");
      expect(f.text).toBe("<p><em>x</em|></p>");
    }
  });

  it("takes the right pair among nested ones", () => {
    const e = editor("<div><div|>a</div><div>b</div></div>", html());
    e.type("x");
    expect(e.text).toBe("<div><divx|>a</divx><div>b</div></div>");
  });

  it("knows components with dots", () => {
    const e = editor("const a = <Menu.Item| on={1}>x</Menu.Item>;", jsx);
    e.type("s");
    expect(e.text).toBe("const a = <Menu.Items| on={1}>x</Menu.Items>;");
  });

  it("leaves everything else alone", () => {
    const a = editor("<div|>x</div>", html());
    a.type(" id");
    expect(a.text).toBe("<div id|>x</div>");
    const b = editor("<br|><p>x</p>", html());
    b.type("x");
    expect(b.text).toBe("<brx|><p>x</p>");
    const c = editor("const f = <T,>(a: T|) => a;", jsx);
    c.type("x");
    expect(c.text).toBe("const f = <T,>(a: Tx|) => a;");
    // Not typed by the user: a formatter, an AI.
    const d = editor("<div|>x</div>", html());
    d.replace(1, 4, "p");
    expect(d.text.replace("|", "")).toBe("<p>x</div>");
    expect(tagPairAt(EditorState.create({ doc: "<a>x</b>", extensions: html() }), 2)).toBeNull();
  });

  it("is one step to undo", () => {
    const e = editor("<b|>x</b>", html());
    e.type("r");
    e.undo();
    expect(e.text).toBe("<b|>x</b>");
  });
});
