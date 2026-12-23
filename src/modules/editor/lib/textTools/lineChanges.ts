// Per-line change kinds between a base version and the live buffer, for the
// editor's change gutter: VS Code's "dirty diff" markers.

import type { Text } from "@codemirror/state";
import { diffLinesMyers } from "@/lib/lang/myersDiff";

export type ChangeKind = "added" | "modified" | "deleted";

export interface LineChange {
  /** 1-based line in the current document. For "deleted", the line after the removal. */
  line: number;
  kind: ChangeKind;
}

/** Neighbouring changed lines, with what stood there before. */
export interface LineHunk {
  /** 1-based first line in the current document; for a pure removal, the line that follows it (which may be past the end). */
  from: number;
  /** Last line, or from - 1 for a pure removal. */
  to: number;
  old: string[];
}

export function lineHunks(base: string, current: string): LineHunk[] {
  const out: LineHunk[] = [];
  let line = 1; // current-document line of the next entry
  let open: LineHunk | null = null;
  for (const e of diffLinesMyers(base, current)) {
    if (e.op === "equal") {
      open = null;
      line++;
      continue;
    }
    if (!open) out.push((open = { from: line, to: line - 1, old: [] }));
    if (e.op === "delete") open.old.push(e.value);
    else open.to = line++;
  }
  return out;
}

export function changesOf(hunks: readonly LineHunk[], lines: number): LineChange[] {
  const out: LineChange[] = [];
  for (const h of hunks) {
    const inserts = h.to - h.from + 1;
    for (let k = 0; k < inserts; k++) out.push({ line: h.from + k, kind: k < h.old.length ? "modified" : "added" });
    if (h.old.length > inserts) out.push({ line: Math.min(h.from + inserts, lines), kind: "deleted" });
  }
  return out;
}

export const lineChanges = (base: string, current: string): LineChange[] => changesOf(lineHunks(base, current), current.split("\n").length);

/** The hunk a line belongs to; a removal belongs to the line after it, or the last one. */
export function hunkAt(hunks: readonly LineHunk[], line: number, lines: number): LineHunk | null {
  return hunks.find((h) => line >= h.from && line <= h.to) ?? hunks.find((h) => h.old.length > h.to - h.from + 1 && line === Math.min(h.to + 1, lines)) ?? null;
}

/** The edit that puts a hunk's old lines back. */
export function revertHunk(doc: Text, h: LineHunk): { from: number; to: number; insert: string } {
  const old = h.old.join("\n");
  if (!doc.length) return { from: 0, to: 0, insert: old };
  if (h.to < h.from) {
    if (h.from > doc.lines) return { from: doc.length, to: doc.length, insert: `\n${old}` };
    const at = doc.line(h.from).from;
    return { from: at, to: at, insert: `${old}\n` };
  }
  const from = doc.line(h.from).from;
  const to = doc.line(h.to).to;
  if (h.old.length) return { from, to, insert: old };
  // Lines that were added go with one of the line breaks around them.
  if (h.to < doc.lines) return { from, to: to + 1, insert: "" };
  return { from: Math.max(0, from - 1), to, insert: "" };
}
