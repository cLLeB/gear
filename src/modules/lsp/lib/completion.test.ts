import { EditorState, Text, type Transaction, type TransactionSpec } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { describe, expect, it, vi } from "vitest";
import type { GearLspClient } from "./client";
import { carry, follow, type LspCompletionItem, lspCompletionSource, placeItems } from "./completion";

const doc = (s: string) => Text.of(s.split("\n"));
const at = (line: number, a: number, b = a) => ({ start: { line, character: a }, end: { line, character: b } });

function setup(text: string, items: LspCompletionItem[], full: Partial<LspCompletionItem> = {}) {
  const asked: string[] = [];
  const client = {
    ready: true,
    capabilities: { completionProvider: { resolveProvider: true, triggerCharacters: ["."] }, executeCommandProvider: { commands: ["srv.do"] } },
    runs: (c: string) => c === "srv.do",
    executeCommand: vi.fn(async () => {}),
    completion: vi.fn(async () => ({ items })),
    completionResolve: vi.fn(async (i: LspCompletionItem) => {
      asked.push(view.state.doc.toString());
      await new Promise((r) => setTimeout(r, 5));
      return { ...i, ...full };
    }),
  };
  // An editor without a page: its state, and what follows its changes.
  const fake = {
    state: EditorState.create({ doc: text, selection: { anchor: text.length } }),
    dom: { isConnected: true },
    dispatch(spec: TransactionSpec | Transaction) {
      const tr = "startState" in spec ? (spec as Transaction) : fake.state.update(spec as TransactionSpec);
      fake.state = tr.state;
      plugin.update(tr);
    },
  };
  const view = fake as unknown as EditorView;
  const plugin = follow(view);
  const source = lspCompletionSource(client as unknown as GearLspClient, "file:///a.ts");
  const ask = (explicit = false) => source(new CompletionContext(view.state, view.state.doc.length, explicit));
  return { view, client, asked, ask };
}
const wait = () => new Promise((r) => setTimeout(r, 25));

describe("completions from a language server", () => {
  it("add the import that comes later, even when more was typed meanwhile", async () => {
    const { view, asked, ask } = setup("const a = 1;\nuseSt", [{ label: "useState" }], { additionalTextEdits: [{ range: at(0, 0), newText: 'import { useState } from "react";\n' }] });
    const r = await ask();
    const o = r!.options[0];
    (o.apply as (v: EditorView, c: typeof o, a: number, b: number) => void)(view, o, r!.from, view.state.doc.length);
    expect(view.state.doc.toString()).toBe("const a = 1;\nuseState");
    view.dispatch({ changes: { from: view.state.doc.length, insert: "(0)" } });
    await wait();
    expect(view.state.doc.toString()).toBe('import { useState } from "react";\nconst a = 1;\nuseState(0)');
    // The server was asked about the file as it was when it offered the item.
    expect(asked).toEqual(["const a = 1;\nuseSt"]);
  });

  it("insert what the server says to, not the label", async () => {
    const { view, ask } = setup("ma", [{ label: "map(…)", filterText: "map", insertText: "map(${1:fn})$0", insertTextFormat: 2 }]);
    const r = await ask();
    const o = r!.options[0];
    expect([o.label, o.displayLabel]).toEqual(["map", "map(…)"]);
    (o.apply as (v: EditorView, c: typeof o, a: number, b: number) => void)(view, o, r!.from, 2);
    expect(view.state.doc.toString()).toBe("map(fn)");
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("fn");
  });

  it("puts the cursor after the text and runs only the server's own commands", async () => {
    const { view, client, ask } = setup("a.fo", [{ label: "foo", command: { title: "x", command: "editor.hints" } }]);
    const r = await ask();
    const o = r!.options[0];
    (o.apply as (v: EditorView, c: typeof o, a: number, b: number) => void)(view, o, r!.from, 4);
    expect(view.state.selection.main.head).toBe(5);
    await wait();
    expect(client.executeCommand).not.toHaveBeenCalled();
  });

  it("don't ask for nothing", async () => {
    const { client, ask } = setup("a = ", [{ label: "x" }]);
    expect(await ask()).toBeNull();
    expect(client.completion).not.toHaveBeenCalled();
    expect(await ask(true)).not.toBeNull();
  });

  it("match names with more than letters in them", () => {
    const css = doc("  -web");
    expect(placeItems([{ label: "-webkit-x", textEdit: { newText: "-webkit-x", range: at(0, 2, 6) } }], css, 6, 3)).toEqual({ from: 2, texts: ["-webkit-x"] });
    // "a.na" where one item also replaces the dot.
    const js = doc("a.na");
    const items = [{ label: "name" }, { label: "nav" }, { label: "nap", filterText: ".nap", textEdit: { newText: "?.nap", range: at(0, 1, 4) } }];
    expect(placeItems(items, js, 4, 2)).toEqual({ from: 2, texts: ["name", "nav", "nap"] });
  });

  it("move edits after the word along with what was typed", () => {
    expect(carry([{ range: at(0, 0), newText: "x" }, { range: at(1, 0), newText: "y" }], doc("ab\ncd"), doc("abZZ\ncd"), 0)).toEqual([
      { from: 0, to: 0, insert: "x" },
      { from: 5, to: 5, insert: "y" },
    ]);
  });
});
