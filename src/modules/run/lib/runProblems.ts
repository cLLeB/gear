/**
 * Errors from the last run, drawn in the editor: a traceback's or compiler's
 * file:line becomes an underline and a gutter mark in that file, so the fix
 * starts where the code is. The next run replaces them.
 */

import { type Diagnostic, linter } from "@codemirror/lint";
import { type ChangeDesc, type Extension, StateEffect, type Text } from "@codemirror/state";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { matchProblems, type Problem, resolveProblemPath } from "@/modules/terminal/features/problemMatchers";

export type RunProblem = Problem & { path: string };

const problemsChanged = StateEffect.define<null>();

const keyOf = (p: string) => p.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();

let problems = new Map<string, RunProblem[]>();
const listeners = new Set<() => void>();

function publish(next: Map<string, RunProblem[]>): void {
  problems = next;
  for (const l of listeners) l();
}

/** Problems found in a finished run's output, resolved against where it ran. */
export function problemsFromOutput(output: string, cwd: string | null): RunProblem[] {
  return matchProblems(output).map((p) => ({ ...p, path: resolveProblemPath(p.file, cwd) }));
}

export function setRunProblems(list: RunProblem[]): void {
  const next = new Map<string, RunProblem[]>();
  for (const p of list) {
    const k = keyOf(p.path);
    next.set(k, [...(next.get(k) ?? []), p]);
  }
  publish(next);
}

export function clearRunProblems(): void {
  if (problems.size) publish(new Map());
}

export function runProblemsFor(path: string): RunProblem[] {
  return problems.get(keyOf(path)) ?? [];
}

/** A problem's line (and column, when known) as a document range. */
export function problemRange(doc: Text, p: Pick<Problem, "line" | "column">): { from: number; to: number } | null {
  if (p.line < 1 || p.line > doc.lines) return null;
  const line = doc.line(p.line);
  if (p.column && p.column >= 1 && p.column <= line.length + 1) {
    const from = line.from + p.column - 1;
    // Underline the word at the column, or one character.
    const rest = line.text.slice(p.column - 1);
    const word = /^[\w$.]+/.exec(rest)?.[0].length ?? 1;
    return { from, to: Math.min(line.to, from + Math.max(1, word)) };
  }
  // No column: the line's text without its indentation.
  const indent = /^\s*/.exec(line.text)?.[0].length ?? 0;
  return { from: line.from + indent, to: Math.max(line.from + indent, line.to) };
}

/**
 * After an edit: problems on lines the edit touched are dropped (that is the
 * fix, or the code they pointed at is gone); the rest follow their line.
 */
export function remapProblems(list: RunProblem[], before: Text, after: Text, changes: ChangeDesc): RunProblem[] {
  const out: RunProblem[] = [];
  for (const p of list) {
    if (p.line < 1 || p.line > before.lines) continue;
    const line = before.line(p.line);
    let touched = false;
    changes.iterChangedRanges((fromA, toA) => {
      if (fromA <= line.to && toA >= line.from) touched = true;
    });
    if (touched) continue;
    out.push({ ...p, line: after.lineAt(changes.mapPos(line.from)).number });
  }
  return out;
}

/** Editor extension: shows the last run's problems for the file `getPath()` returns. */
export function runProblems(getPath: () => string | undefined | null): Extension {
  const source = linter(
    (view): Diagnostic[] => {
      const path = getPath();
      if (!path) return [];
      const out: Diagnostic[] = [];
      for (const p of runProblemsFor(path)) {
        const range = problemRange(view.state.doc, p);
        if (range) out.push({ ...range, severity: p.severity, message: p.message, source: `last run (${p.source})` });
      }
      return out;
    },
    {
      delay: 0,
      // forceLinting only hurries a lint that is already due; a new set of
      // problems has to ask for one.
      needsRefresh: (update) => update.transactions.some((tr) => tr.effects.some((e) => e.is(problemsChanged))),
    },
  );
  const refresh = ViewPlugin.fromClass(
    class {
      private readonly off: () => void;
      constructor(view: EditorView) {
        // Deferred: publish can happen while another view is mid-update.
        const relint = () => queueMicrotask(() => view.dom.isConnected && view.dispatch({ effects: problemsChanged.of(null) }));
        listeners.add(relint);
        this.off = () => listeners.delete(relint);
      }
      update(update: ViewUpdate) {
        if (!update.docChanged) return;
        const path = getPath();
        const key = path ? keyOf(path) : null;
        const mine = key ? problems.get(key) : undefined;
        if (!key || !mine?.length) return;
        const next = remapProblems(mine, update.startState.doc, update.state.doc, update.changes);
        if (next.length === mine.length && next.every((p, i) => p.line === mine[i].line)) return;
        const all = new Map(problems);
        if (next.length) all.set(key, next);
        else all.delete(key);
        publish(all);
      }
      destroy() {
        this.off();
      }
    },
  );
  return [source, refresh];
}
