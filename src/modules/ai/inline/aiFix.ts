// "Fix with AI" on every error and warning shown in the editor, whichever
// linter reported it: the fix runs as an inline edit of those lines, so it is
// reviewed as a diff before it's kept.

import { type Diagnostic, linter } from "@codemirror/lint";
import type { EditorState, Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { getActiveEditor } from "@/modules/editor/lib/activeEditor";
import { openInlineEdit, submitInlineEdit } from "./inlineEdit";

/** The instruction sent for a diagnostic. */
export function fixInstruction(d: Pick<Diagnostic, "severity" | "message" | "source">): string {
  const what = d.severity === "error" ? "error" : "warning";
  return `Fix this ${what}${d.source ? ` (from ${d.source})` : ""}: ${d.message.trim()}`;
}

// The tooltip runs an action by finding its diagnostic in the lint state by
// identity, so the action goes onto the original objects, not copies.
export function withAiFix(diagnostics: readonly Diagnostic[], _state?: EditorState): Diagnostic[] {
  for (const d of diagnostics) {
    if (d.severity !== "error" && d.severity !== "warning") continue;
    if (d.actions?.some((a) => a.name === "Fix with AI")) continue;
    (d as { actions?: Diagnostic["actions"] }).actions = [...(d.actions ?? []), { name: "Fix with AI", apply: (view: EditorView, from: number, to: number) => void fixWithAi(view, from, to, d) }];
  }
  return diagnostics.slice();
}

export async function fixWithAi(view: EditorView, from: number, to: number, d: Pick<Diagnostic, "severity" | "message" | "source">): Promise<void> {
  const active = getActiveEditor();
  const mine = active?.view === view ? active : null;
  view.dispatch({ selection: { anchor: from, head: Math.max(from, to) } });
  openInlineEdit(view, mine?.languageId ?? "", mine?.path);
  await submitInlineEdit(fixInstruction(d));
}

/** Adds the action to diagnostic tooltips; reports nothing itself. */
export const aiFixActions: Extension = linter(null, { tooltipFilter: withAiFix });
