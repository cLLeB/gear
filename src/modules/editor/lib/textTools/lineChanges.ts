// Per-line change kinds between a base version and the live buffer, for the
// editor's change gutter: VS Code's "dirty diff" markers.

import type { Text } from "@codemirror/state";
import { diff } from "@codemirror/merge";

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

/** A text as one character per line, equal lines the same one; null with more different lines than there are characters. */
function asCharacters(texts: string[][]): string[] | null {
  const known = new Map<string, number>();
  const out: string[] = [];
  for (const lines of texts) {
    const units = new Uint16Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      let c = known.get(lines[i]);
      if (c === undefined) {
        // Not the halves of surrogate pairs, which a text diff keeps together.
        c = known.size + 1 < 0xd800 ? known.size + 1 : known.size + 1 + 0x800;
        if (c > 0xffff) return null;
        known.set(lines[i], c);
      }
      units[i] = c;
    }
    let s = "";
    for (let i = 0; i < units.length; i += 8192) s += String.fromCharCode(...units.subarray(i, i + 8192));
    out.push(s);
  }
  return out;
}

const linesOf = (s: string) => (s.length ? s.split("\n") : []);

export function lineHunks(base: string, current: string): LineHunk[] {
  if (base === current) return [];
  const a = linesOf(base);
  const b = linesOf(current);
  const chars = asCharacters([a, b]);
  // A file rewritten from top to bottom gets a coarser answer, not a frozen window.
  const parts = chars ? diff(chars[0], chars[1], { scanLimit: 2000, timeout: 250 }) : [{ fromA: 0, toA: a.length, fromB: 0, toB: b.length }];
  return parts.map((p) => ({ from: p.fromB + 1, to: p.toB, old: a.slice(p.fromA, p.toA) }));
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
