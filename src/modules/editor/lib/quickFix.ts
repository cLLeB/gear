// Ctrl+. on a line: every fix on offer there - from Gear's own checks, the
// language server and AI - plus the server's refactorings for the selection.

import { type Diagnostic, forEachDiagnostic, linter } from "@codemirror/lint";
import { type EditorState, Facet, type Extension } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import { toast } from "sonner";
import { quickPick } from "@/modules/quick-pick";

export interface FixItem {
  title: string;
  group: "Fix" | "Refactor" | "Whole file";
  preferred?: boolean;
  run: () => void | Promise<void>;
}

export type FixSource = (view: EditorView, from: number, to: number) => Promise<FixItem[]>;

/** Where fixes come from besides the messages themselves (a language server). */
export const fixSource = Facet.define<FixSource>();

const GROUPS: readonly FixItem["group"][] = ["Fix", "Refactor", "Whole file"];

/** Best first within Fix, then refactorings; the same title only once. */
export function orderFixes(items: readonly FixItem[]): FixItem[] {
  const seen = new Set<string>();
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => GROUPS.indexOf(a.item.group) - GROUPS.indexOf(b.item.group) || Number(!!b.item.preferred) - Number(!!a.item.preferred) || a.i - b.i)
    .map((x) => x.item)
    .filter((x) => {
      const k = `${x.group}\0${x.title}`;
      return seen.has(k) ? false : (seen.add(k), true);
    });
}

function lineFixes(view: EditorView, from: number, to: number): FixItem[] {
  const { doc } = view.state;
  const start = doc.lineAt(from).from;
  const end = doc.lineAt(to).to;
  const out: FixItem[] = [];
  forEachDiagnostic(view.state, (d, dFrom, dTo) => {
    if (dTo < start || dFrom > end) return;
    for (const a of d.actions ?? []) {
      if (a.name === MORE) continue;
      const ai = a.name === "Fix with AI";
      out.push({ title: ai ? `Fix with AI: ${d.message.split("\n")[0]}` : a.name, group: "Fix", run: () => a.apply(view, dFrom, dTo) });
    }
  });
  // AI is the fallback, after the exact fixes.
  return out.sort((a, b) => Number(a.title.startsWith("Fix with AI")) - Number(b.title.startsWith("Fix with AI")));
}

export async function openQuickFix(view: EditorView, at?: { from: number; to: number }): Promise<void> {
  const { from, to } = at ?? view.state.selection.main;
  const doc = view.state.doc;
  const found = await Promise.all(view.state.facet(fixSource).map((s) => s(view, from, to).catch((e): FixItem[] => (console.warn("[quick fix]", e), []))));
  const items = orderFixes([...found.flat(), ...lineFixes(view, from, to)]);
  if (!items.length) return void toast.info("No fixes or refactorings here");
  const pick = await quickPick(
    items.map((x) => ({ label: x.title, description: x.preferred ? "suggested" : undefined, group: x.group, value: x })),
    { title: "Quick fix", placeholder: "Fixes and refactorings for this spot" },
  );
  if (!pick) return;
  // Edits are worked out for the text as it was.
  if (view.state.doc !== doc) return void toast.info("The file changed meanwhile: press Ctrl+. again");
  view.focus();
  await pick.run();
}

const MORE = "More fixes…";

/** On messages the server may know a fix for: a way in from the message itself. */
function withMore(diagnostics: readonly Diagnostic[], state: EditorState): Diagnostic[] {
  if (state.facet(fixSource).length)
    for (const d of diagnostics) {
      if (d.actions?.some((a) => a.name === MORE)) continue;
      (d as { actions?: Diagnostic["actions"] }).actions = [{ name: MORE, apply: (view: EditorView, from: number, to: number) => void openQuickFix(view, { from, to }) }, ...(d.actions ?? [])];
    }
  return diagnostics.slice();
}

export const quickFixes: Extension = [
  linter(null, { tooltipFilter: withMore }),
  keymap.of([
    {
      key: "Mod-.",
      preventDefault: true,
      run: (view) => {
        void openQuickFix(view);
        return true;
      },
    },
  ]),
];
