import { snippet } from "@codemirror/autocomplete";
import type { Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { BRACE, toTemplate, type Vars } from "./parse";

/** Put a snippet in place of from…to, with its tab stops ready. */
export function insertBody(view: Pick<EditorView, "state" | "dispatch">, body: string, vars: Vars, from: number, to: number): void {
  const dispatch = (tr: Transaction) => {
    const changes: { from: number; to: number; insert: string }[] = [];
    tr.changes.iterChanges((a, b, _c, _d, text) => changes.push({ from: a, to: b, insert: text.toString().replaceAll(BRACE, "{") }));
    view.dispatch({ changes, selection: tr.selection, effects: tr.effects, scrollIntoView: true, userEvent: "input.complete" });
  };
  snippet(toTemplate(body, vars))({ state: view.state, dispatch }, null, from, to);
}
