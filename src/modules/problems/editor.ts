// The editor's side of the problems list: tells it what is wrong in this
// file, and underlines what builds, checks and AI reviews reported here.

import { type Diagnostic, forceLinting, forEachDiagnostic, linter, setDiagnosticsEffect } from "@codemirror/lint";
import { type Extension, StateEffect, StateField, type Text } from "@codemirror/state";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { dropReported, type Problem, reportedFor, setEditorProblems, useProblems } from "./store";

interface Placed {
  problem: Problem;
  from: number;
  to: number;
}
type Shown = Diagnostic & { reported?: Problem };

const setPlaced = StateEffect.define<Placed[]>();

/** Where a line and column land in the text: the word there, or the rest of the line. */
export function place(doc: Text, p: Problem): Placed {
  const line = doc.line(Math.max(1, Math.min(p.line, doc.lines)));
  const indent = line.text.length - line.text.trimStart().length;
  const col = p.column > 1 ? Math.min(p.column - 1, line.length) : indent;
  const word = /^[\w$]+/.exec(line.text.slice(col));
  const to = word && p.column > 1 ? line.from + col + word[0].length : line.from + line.text.trimEnd().length;
  return { problem: p, from: line.from + col, to: Math.max(line.from + col, to) };
}

const placed = StateField.define<Placed[]>({
  create: () => [],
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setPlaced)) return e.value;
    if (!v.length || !tr.docChanged) return v;
    // A line that was edited may be fixed: only the next check can tell.
    return v.flatMap((x) => {
      const line = tr.startState.doc.lineAt(x.from);
      return tr.changes.touchesRange(line.from, line.to) ? [] : [{ ...x, from: tr.changes.mapPos(x.from, 1), to: tr.changes.mapPos(x.to, -1) }];
    });
  },
});

function collect(view: EditorView, path: string): Problem[] {
  const out: Problem[] = [];
  forEachDiagnostic(view.state, (d, from) => {
    // Reported ones are in the list already.
    if ((d as Shown).reported) return;
    const line = view.state.doc.lineAt(from);
    out.push({ path, line: line.number, column: from - line.from + 1, severity: d.severity, message: d.message, source: d.source ?? "" });
  });
  return out;
}

export function problemsInEditor(getPath: () => string): Extension {
  return [
    placed,
    linter((view) => view.state.field(placed).map(({ problem: p, from, to }): Shown => ({ from, to: Math.max(from, to), severity: p.severity, message: p.message, source: p.source, reported: p })), {
      delay: 300,
      needsRefresh: (u) => u.transactions.some((t) => t.effects.some((e) => e.is(setPlaced))),
    }),
    ViewPlugin.fromClass(
      class {
        timer: ReturnType<typeof setTimeout> | null = null;
        path = "";
        shown: Problem[] = [];
        off: () => void;
        constructor(readonly view: EditorView) {
          this.off = useProblems.subscribe((s, prev) => s.reports !== prev.reports && this.showReported());
          this.soon();
          setTimeout(() => this.showReported(), 0);
        }
        showReported() {
          const path = getPath();
          if (!path || !this.view.dom.isConnected) return;
          const list = reportedFor(useProblems.getState().reports, path);
          if (list.length === this.shown.length && list.every((p, i) => p === this.shown[i])) return;
          this.shown = list;
          // Keep the ones already placed: the text may have moved since.
          const now = new Map(this.view.state.field(placed).map((x) => [x.problem, x]));
          this.view.dispatch({ effects: setPlaced.of(list.map((p) => now.get(p) ?? place(this.view.state.doc, p))) });
          forceLinting(this.view);
        }
        update(u: ViewUpdate) {
          if (u.docChanged && this.shown.length) {
            const left = new Set(u.state.field(placed).map((x) => x.problem));
            const gone = this.shown.filter((p) => !left.has(p));
            if (gone.length && u.transactions.some((t) => t.isUserEvent("input") || t.isUserEvent("delete") || t.isUserEvent("undo") || t.isUserEvent("redo"))) {
              this.shown = this.shown.filter((p) => left.has(p));
              queueMicrotask(() => dropReported(new Set(gone)));
            } else if (gone.length) {
              // The text was replaced (loaded, reloaded): put them back by line.
              this.shown = [];
              setTimeout(() => this.showReported(), 0);
            }
          }
          if (u.transactions.some((t) => t.effects.some((e) => e.is(setDiagnosticsEffect)))) this.soon();
        }
        soon() {
          if (this.timer) return;
          this.timer = setTimeout(() => {
            this.timer = null;
            const path = getPath();
            if (this.path && this.path !== path) setEditorProblems(this.path, null);
            this.path = path;
            if (path) setEditorProblems(path, collect(this.view, path));
          }, 80);
        }
        destroy() {
          this.off();
          if (this.timer) clearTimeout(this.timer);
          if (this.path) setEditorProblems(this.path, null);
        }
      },
    ),
  ];
}
