// The AI's edits, shown in the file they were made to: old lines in red above
// the new ones, each change to keep or undo. What the user types meanwhile is
// theirs: it never shows up as something the AI did.

import { invertedEffects } from "@codemirror/commands";
import { type ChangeDesc, type EditorState, type Extension, StateEffect, StateField, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, type Panel, showPanel, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { ExternalChange } from "@uiw/react-codemirror";
import { toast } from "sonner";
import { aiEditOf, lf, rebaseAiEdit, reopenAiEdit, settleAiEdit, useAiEdits, wasLoaded } from "@/modules/ai/lib/aiEdits";
import { pathKey } from "@/modules/ai/lib/checkpoints";
import { editorFile } from "@/modules/editor/lib/activeEditor";
import { fromDisk } from "@/modules/editor/lib/externalFormat";
import { loadBase } from "@/modules/editor/lib/gitGutter";
import { type ChangeAction, oldLinesTheme, showHunk } from "@/modules/editor/lib/oldLines";
import { type LineHunk, lineHunks, revertHunk } from "@/modules/editor/lib/textTools/lineChanges";
import { GIT_CHANGED_EVENT } from "@/modules/git-actions/partialApply";
import { getFeature } from "@/modules/settings/useFeature";

/** One change, by where it is in the text, so it moves along with edits around it. */
export interface Span {
  from: number;
  to: number;
  old: string[];
  /** Lines were only removed: before the line at `from`, or after the last one. */
  gone?: "before" | "after";
}

export function toSpan(state: EditorState, h: LineHunk): Span {
  const { doc } = state;
  if (h.to >= h.from) return { from: doc.line(h.from).from, to: doc.line(h.to).to, old: h.old };
  const past = h.from > doc.lines;
  const at = past ? doc.length : doc.line(h.from).from;
  return { from: at, to: at, old: h.old, gone: past ? "after" : "before" };
}

export function toHunk(state: EditorState, s: Span): LineHunk {
  const { doc } = state;
  if (s.gone) {
    const from = s.gone === "after" ? doc.lines + 1 : doc.lineAt(s.from).number;
    return { from, to: from - 1, old: s.old };
  }
  return { from: doc.lineAt(s.from).number, to: doc.lineAt(s.to).number, old: s.old };
}

export const moveSpan = (s: Span, c: ChangeDesc): Span => ({ ...s, from: c.mapPos(s.from, -1), to: c.mapPos(s.to, s.gone ? -1 : 1) });

/** The text without these changes, and with everything else that was typed. */
export function without(state: EditorState, spans: readonly Span[]): string {
  return state.changes(spans.map((s) => revertHunk(state.doc, toHunk(state, s)))).apply(state.doc).toString();
}

const setSpans = StateEffect.define<Span[]>({ map: (v, c) => v.map((s) => moveSpan(s, c)) });

const ACTIONS: readonly ChangeAction[] = [
  { label: "Keep", title: "Keep this change", kind: "good", run: (v, h) => keep(v, [spanOf(v, h)]) },
  { label: "Undo", title: "Put the old lines back", kind: "bad", run: (v, h) => void undo(v, [spanOf(v, h)]) },
];

const reread = (tr: Transaction) => !!(tr.annotation(ExternalChange) || tr.annotation(fromDisk));

const field = StateField.define<{ spans: Span[]; deco: DecorationSet }>({
  create: () => ({ spans: [], deco: Decoration.none }),
  update(v, tr) {
    let next = v;
    // Another text altogether (the file was read again): compared anew right after.
    if (reread(tr)) next = { spans: [], deco: Decoration.none };
    else if (tr.docChanged && v.spans.length) next = { spans: v.spans.map((s) => moveSpan(s, tr.changes)), deco: v.deco.map(tr.changes) };
    for (const e of tr.effects) if (e.is(setSpans)) next = { spans: e.value, deco: Decoration.set(e.value.flatMap((s) => showHunk(tr.state, toHunk(tr.state, s), "AI", ACTIONS)), true) };
    return next;
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), showPanel.from(f, (v) => (v.spans.length ? panel : null))],
});

const spansOf = (view: EditorView): Span[] => view.state.field(field, false)?.spans ?? [];

/** The button's change may have moved a little since it was drawn. */
function spanOf(view: EditorView, h: LineHunk): Span | undefined {
  const old = h.old.join("\n");
  const away = (s: Span) => Math.abs(toHunk(view.state, s).from - h.from);
  return spansOf(view)
    .filter((s) => s.old.join("\n") === old)
    .sort((a, b) => away(a) - away(b))[0];
}

/** Tell the list of AI edits what is left to look at. */
function settle(view: EditorView): void {
  const path = view.plugin(plugin)?.path();
  if (!path) return;
  const doc = view.state.doc.toString();
  const spans = spansOf(view);
  if (!spans.length) settleAiEdit(path, doc);
  else if (!editorFile(view)?.isDirty()) rebaseAiEdit(path, without(view.state, spans), doc);
}

function keep(view: EditorView, which: readonly (Span | undefined)[]): void {
  view.dispatch({ effects: setSpans.of(spansOf(view).filter((s) => !which.includes(s))) });
  settle(view);
  view.focus();
}

async function undo(view: EditorView, which: readonly (Span | undefined)[]): Promise<void> {
  if (view.state.readOnly) return;
  const { state } = view;
  const file = editorFile(view);
  // The AI saved its change, so taking it back is saved too, unless there is more in the file that isn't.
  const save = file && !file.isDirty();
  const all = spansOf(view);
  const changes = state.changes(all.filter((s) => which.includes(s)).map((s) => revertHunk(state.doc, toHunk(state, s))));
  view.dispatch({ changes, effects: setSpans.of(all.filter((s) => !which.includes(s)).map((s) => moveSpan(s, changes))), userEvent: "revert" });
  view.focus();
  if (save) await file.save();
  settle(view);
}

/** Go to the next or previous change; dir 0 is the first one. */
function step(view: EditorView, dir: 1 | -1 | 0): boolean {
  const spans = spansOf(view);
  if (!spans.length) return false;
  const head = view.state.selection.main.head;
  const next = dir === 0 ? spans[0] : dir > 0 ? (spans.find((s) => s.from > head) ?? spans[0]) : ([...spans].reverse().find((s) => s.from < head) ?? spans[spans.length - 1]);
  view.dispatch({ selection: { anchor: next.from }, effects: EditorView.scrollIntoView(next.from, { y: "center" }) });
  view.focus();
  return true;
}

const NONE = "No AI changes to look at in this file";
export const nextAiEdit = (view: EditorView) => void (step(view, 1) || toast.info(NONE));
export const firstAiEdit = (view: EditorView) => step(view, 0);
export const keepAiEdits = (view: EditorView) => void (spansOf(view).length ? keep(view, spansOf(view)) : toast.info(NONE));
export const undoAiEdits = (view: EditorView) => void (spansOf(view).length ? undo(view, spansOf(view)) : toast.info(NONE));

function panel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-ai-edits";
  const label = dom.appendChild(document.createElement("span"));
  const button = (text: string, title: string, run: () => void, cls = "") => {
    const b = dom.appendChild(document.createElement("button"));
    b.type = "button";
    b.className = `cm-old-btn ${cls}`;
    b.textContent = text;
    b.title = title;
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = run;
  };
  button("↑", "Previous change", () => step(view, -1));
  button("↓", "Next change", () => step(view, 1));
  button("Keep all", "Keep every change the AI made to this file", () => keepAiEdits(view), "cm-old-good");
  button("Undo all", "Put this file back, except for what you changed yourself", () => undoAiEdits(view), "cm-old-bad");
  const draw = (state: EditorState) => {
    const { spans } = state.field(field);
    const at = spans.findIndex((s) => state.selection.main.head >= s.from && state.selection.main.head <= s.to);
    label.textContent = `${at < 0 ? spans.length : `${at + 1} of ${spans.length}`} AI ${spans.length === 1 ? "change" : "changes"}`;
  };
  draw(view.state);
  return { dom, update: (u) => draw(u.state) };
}

const byHistory = (tr: Transaction) => (tr.isUserEvent("undo") || tr.isUserEvent("redo")) && tr.effects.some((e) => e.is(setSpans));

const plugin = ViewPlugin.define<{ path: () => string | null; update(u: ViewUpdate): void; destroy(): void }, () => string | null>((view, path) => {
  let seen = 0;
  let redraw: ReturnType<typeof setTimeout> | undefined;
  let gone = false;
  const later = (f: () => void) => setTimeout(() => !gone && f(), 0);

  /** Compare with the text from before the AI. */
  const compare = () => {
    const file = path();
    const edit = file ? aiEditOf(file) : undefined;
    if (!file || !edit || edit.original === null || !getFeature("editor.aiEdits")) {
      if (spansOf(view).length) view.dispatch({ effects: setSpans.of([]) });
      return;
    }
    seen = edit.seq;
    const doc = view.state.doc.toString();
    // Changed by something else while Gear was closed: whose work it is can't be told any more.
    if (wasLoaded(edit) && doc !== lf(edit.current) && !editorFile(view)?.isDirty()) return settleAiEdit(file);
    const spans = lineHunks(lf(edit.original), doc).map((h) => toSpan(view.state, h));
    view.dispatch({ effects: setSpans.of(spans) });
    if (!spans.length) settleAiEdit(file, doc);
    else committed();
  };

  /** What was staged or committed as it is has been accepted. */
  const committed = () => {
    const file = path();
    if (!file || !spansOf(view).length) return;
    void loadBase(file).then((base) => {
      if (!gone && base?.text === view.state.doc.toString() && spansOf(view).length) settleAiEdit(file);
    });
  };

  const listChanged = () => {
    const file = path();
    const edit = file ? aiEditOf(file) : undefined;
    if (!edit) return void (spansOf(view).length && compare());
    // A new write shows once the editor has read it.
    if (edit.seq !== seen && lf(edit.current) === view.state.doc.toString()) compare();
  };

  const saved = (e: Event) => {
    const file = path();
    const { path: which } = (e as CustomEvent<{ path: string }>).detail;
    if (file && spansOf(view).length && pathKey(which) === pathKey(file)) settle(view);
  };

  const off = useAiEdits.subscribe(() => later(listChanged));
  window.addEventListener("gear:file-saved", saved);
  window.addEventListener(GIT_CHANGED_EVENT, committed);
  later(compare);

  return {
    path,
    update(u) {
      if (u.transactions.some(reread)) return void later(compare);
      if (u.transactions.some(byHistory))
        return void later(() => {
          const file = path();
          const spans = spansOf(view);
          if (file && spans.length && !aiEditOf(file)) reopenAiEdit(file, without(view.state, spans), view.state.doc.toString());
        });
      if (!u.docChanged || !spansOf(view).length) return;
      clearTimeout(redraw);
      redraw = setTimeout(() => {
        if (gone) return;
        // A change the user took back by hand is no longer one.
        const spans = spansOf(view).filter((s) => s.gone || view.state.sliceDoc(s.from, s.to) !== s.old.join("\n"));
        view.dispatch({ effects: setSpans.of(spans) });
        if (!spans.length) settle(view);
      }, 250);
    },
    destroy() {
      gone = true;
      clearTimeout(redraw);
      off();
      window.removeEventListener("gear:file-saved", saved);
      window.removeEventListener(GIT_CHANGED_EVENT, committed);
    },
  };
});

export function aiEditsView(path: () => string | null): Extension {
  return [
    field,
    plugin.of(path),
    // Ctrl+Z after "Undo" brings the change back, still to be looked at.
    invertedEffects.of((tr) => (tr.docChanged && tr.effects.some((e) => e.is(setSpans)) ? [setSpans.of(tr.startState.field(field).spans)] : [])),
    oldLinesTheme,
    EditorView.baseTheme({
      ".cm-ai-edits": { display: "flex", alignItems: "center", gap: "4px", padding: "4px 8px", fontFamily: "var(--font-sans, system-ui)", fontSize: "11.5px", color: "var(--muted-foreground)", "& > span": { marginRight: "auto" } },
    }),
  ];
}
