import { presentableDiff } from "@codemirror/merge";

/** Line number (0-based) of each offset, via a sorted list of line starts. */
function lineIndex(doc: string): (pos: number) => number {
  const starts = [0];
  for (let i = 0; i < doc.length; i++) if (doc.charCodeAt(i) === 10) starts.push(i + 1);
  return (pos) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
}

const isLineStart = (doc: string, pos: number) => pos === 0 || doc.charCodeAt(pos - 1) === 10;

/**
 * Lines removed and added, the way a unified diff shows them: a line that
 * changed at all (even re-indented) counts once on each side; whole lines
 * inserted or deleted count only on their side.
 */
export function lineStats(original: string, proposed: string): { added: number; removed: number } {
  const lineA = lineIndex(original);
  const lineB = lineIndex(proposed);
  const removed = new Set<number>();
  const added = new Set<number>();
  for (const c of presentableDiff(original, proposed)) {
    const insertedText = proposed.slice(c.fromB, c.toB);
    const deletedText = original.slice(c.fromA, c.toA);
    // Whole lines inserted between existing ones touch nothing in the original;
    // an empty file has no line to touch (a new file is only added lines).
    const pureInsert = (c.fromA === c.toA && isLineStart(original, c.fromA) && insertedText.endsWith("\n")) || original === "";
    const pureDelete = (c.fromB === c.toB && isLineStart(proposed, c.fromB) && deletedText.endsWith("\n")) || proposed === "";
    if (!pureInsert) for (let l = lineA(c.fromA); l <= lineA(Math.max(c.fromA, c.toA - 1)); l++) removed.add(l);
    if (!pureDelete) for (let l = lineB(c.fromB); l <= lineB(Math.max(c.fromB, c.toB - 1)); l++) added.add(l);
  }
  return { added: added.size, removed: removed.size };
}
