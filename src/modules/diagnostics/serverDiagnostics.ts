// A language server's messages, as one of the editor's lint sources. Setting
// them directly would replace Gear's own, whose next run then replaced them.

import { type Diagnostic, forceLinting, linter } from "@codemirror/lint";
import { type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

const setEffect = StateEffect.define<readonly Diagnostic[]>();

const field = StateField.define<readonly Diagnostic[] | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setEffect)) return e.value;
    // Until the server answers again, keep them on the text they are about.
    return v?.length && tr.docChanged ? v.map((d) => ({ ...d, from: tr.changes.mapPos(d.from, 1), to: Math.max(tr.changes.mapPos(d.from, 1), tr.changes.mapPos(d.to, -1)) })) : v;
  },
});

export function showServerDiagnostics(view: EditorView, list: readonly Diagnostic[]): void {
  view.dispatch({ effects: setEffect.of(list) });
  forceLinting(view);
}

/** Null when no server is looking at this file. */
export const serverDiagnosticsIn = (state: EditorState): readonly Diagnostic[] | null => state.field(field, false) ?? null;

export const serverDiagnostics: Extension = [
  field,
  linter((view) => view.state.field(field) ?? [], { delay: 300, needsRefresh: (u) => u.transactions.some((t) => t.effects.some((e) => e.is(setEffect))) }),
];

/** Gear's own findings, without those the server covers better. */
export function besideServer<T extends { from: number; to: number }>(own: readonly T[], server: readonly Diagnostic[] | null): T[] {
  return own.filter((d) => !server?.some((s) => s.from <= d.to && s.to >= d.from));
}
