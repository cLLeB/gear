// Runs of finished steps (commands, reads, searches) that the chat folds into
// one line, so a long turn reads as what was said and what was changed.

import type { Item, ToolItem } from "./protocol";

/** Steps in a row, at least this many, fold. */
export const RUN_MIN = 3;

export interface StepRun {
  /** The items it covers, from its first step to its last (thoughts between them included). */
  start: number;
  end: number;
  /** Its steps, in order. */
  steps: ToolItem[];
}

/** Edits stay in view to be reviewed, and so do steps still running or waiting for an answer. */
const folds = (x: ToolItem, holdsSteps: boolean) =>
  !holdsSteps && x.diffs.length === 0 && x.toolKind !== "edit" && x.toolKind !== "delete" && x.toolKind !== "move" && (x.status === "completed" || x.status === "failed");

/**
 * The runs to fold. `hidden` items (a subagent's steps, shown in its Task
 * step) are passed over; thinking can sit between the steps; anything else
 * ends a run.
 */
export function stepRuns(items: readonly Item[], hidden: (x: Item) => boolean, holdsSteps: (x: ToolItem) => boolean): StepRun[] {
  const runs: StepRun[] = [];
  let cur: StepRun | null = null;
  const close = () => {
    if (cur && cur.steps.length >= RUN_MIN) runs.push(cur);
    cur = null;
  };
  items.forEach((x, i) => {
    if (hidden(x)) return;
    if (x.kind === "thought" && cur) return;
    if (x.kind === "tool" && folds(x, holdsSteps(x))) {
      if (!cur) cur = { start: i, end: i, steps: [] };
      cur.end = i;
      cur.steps.push(x);
      return;
    }
    close();
  });
  close();
  return runs;
}

/** "Ran 9 commands · read 4 files · searched twice". */
export function runLabel(steps: readonly ToolItem[]): string {
  const count = (k: ToolItem["toolKind"][]) => steps.filter((s) => k.includes(s.toolKind)).length;
  const commands = count(["execute"]);
  const reads = count(["read"]);
  const searches = count(["search"]);
  const fetches = count(["fetch"]);
  const other = steps.length - commands - reads - searches - fetches;
  const n = (k: number, one: string, many: string) => (k === 1 ? one : many.replace("#", String(k)));
  const parts = [
    commands ? n(commands, "ran a command", "ran # commands") : null,
    reads ? n(reads, "read a file", "read # files") : null,
    searches ? n(searches, "searched once", searches === 2 ? "searched twice" : "searched # times") : null,
    fetches ? n(fetches, "fetched a page", "fetched # pages") : null,
    other ? n(other, "1 other step", "# other steps") : null,
  ].filter((p): p is string => !!p);
  const text = parts.join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
