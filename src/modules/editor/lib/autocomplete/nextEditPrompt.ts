// What the model is asked, and how its answer is read, when guessing the next
// change from the last ones.

import type { Text } from "@codemirror/state";
import type { LineHunk } from "../textTools/lineChanges";

export const NEXT_EDIT_SYSTEM = `You predict a programmer's next edit. You get the edits they just made and the file they are in, with line numbers. Answer with the one change that most clearly follows from those edits: the same rename or change at the next place that needs it, a call to a function whose parameters changed, the matching type, import, case or test.

Rules:
1. Only what follows from the edits. No improvements, no comments, no reformatting. When nothing clearly follows, answer NONE. NONE is a good answer.
2. Never repeat an edit that is already in the file, and never take one back.
3. One place only, as few lines as possible, nearest to the cursor first. Keep indentation and style exactly.

Answer in exactly one of these forms, with no line numbers in the code, no fences and nothing else:

LINES 12-13
<the lines that replace lines 12 to 13>

AFTER 12
<the lines to insert after line 12>

DELETE 12-13

NONE`;

const MAX_LINES = 400;
const MAX_CHARS = 16_000;
const AROUND = 70;
const MAX_OLD = 12;
const MAX_NEW = 20;

export interface Edited {
  /** Null for the file being edited. */
  file: string | null;
  hunks: LineHunk[];
  /** The text the hunks' line numbers are for. */
  now: Text;
}

const cut = (lines: string[]) => (lines.length > MAX_NEW ? [...lines.slice(0, MAX_NEW), "…"] : lines);
export const newLines = (doc: Text, h: LineHunk) => Array.from({ length: Math.max(0, h.to - h.from + 1) }, (_, i) => doc.line(h.from + i).text);

export function describeEdits(edits: readonly Edited[]): string {
  return edits
    .flatMap((e) => e.hunks.map((h) => [`${e.file ? `In ${e.file}, line` : "Line"} ${h.from}:`, ...cut(h.old).map((l) => `- ${l}`), ...cut(newLines(e.now, h)).map((l) => `+ ${l}`)].join("\n")))
    .join("\n\n");
}

/** Names that went away in the edits: other places that still have them are likely next. */
export function lostNames(edits: readonly Edited[]): string[] {
  const names = (lines: string[]) => new Set(lines.join("\n").match(/[A-Za-z_$][\w$]{2,}/g) ?? []);
  const out = new Set<string>();
  for (const e of edits)
    for (const h of e.hunks) {
      const kept = names(newLines(e.now, h));
      for (const n of names(h.old)) if (!kept.has(n)) out.add(n);
    }
  return [...out].slice(0, 6);
}

/** The lines to show: all of a small file, else those around the cursor and where the lost names still are. */
export function linesToShow(doc: Text, cursorLine: number, names: readonly string[]): number[] {
  if (doc.lines <= MAX_LINES && doc.length <= MAX_CHARS) return Array.from({ length: doc.lines }, (_, i) => i + 1);
  const show = new Set<number>();
  const add = (from: number, to: number) => {
    for (let l = Math.max(1, from); l <= Math.min(doc.lines, to); l++) show.add(l);
  };
  add(cursorLine - AROUND, cursorLine + AROUND);
  if (names.length) {
    const re = new RegExp(`(?<![\\w$])(?:${names.map((n) => n.replace(/\$/g, "\\$")).join("|")})(?![\\w$])`);
    let found = 0;
    let n = 0;
    for (const line of doc.iterLines()) {
      n++;
      if (show.has(n) || !re.test(line)) continue;
      add(n - 2, n + 2);
      if (++found >= 12) break;
    }
  }
  return [...show].sort((a, b) => a - b);
}

export function nextEditPrompt(o: { doc: Text; cursorLine: number; edits: readonly Edited[]; path: string | null }): string {
  const lines = linesToShow(o.doc, o.cursorLine, lostNames(o.edits));
  const shown: string[] = [];
  let prev = 0;
  for (const l of lines) {
    if (l !== prev + 1) shown.push("…");
    shown.push(`${l}| ${o.doc.line(l).text.slice(0, 400)}`);
    prev = l;
  }
  if (prev < o.doc.lines) shown.push("…");
  return `Edits just made, oldest first:\n\n${describeEdits(o.edits)}\n\nThe file now${o.path ? ` (${o.path})` : ""}, cursor on line ${o.cursorLine}:\n\n${shown.join("\n")}\n\nThe next edit:`;
}

/** The place in the text to change; from === to is an insertion. */
export interface NextEdit {
  from: number;
  to: number;
  insert: string;
}

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/** The answer as an edit, or null when there is none worth showing. */
export function readNextEdit(answer: string, doc: Text, edits: readonly Edited[]): NextEdit | null {
  const text = answer.replace(/\r\n?/g, "\n").replace(/^\s*```[\w-]*\n/, "").replace(/\n```\s*$/, "");
  const m = /^\s*(LINES|AFTER|DELETE)\s+(\d+)(?:\s*-\s*(\d+))?[ \t]*(?:\n|$)/.exec(text);
  if (!m) return null;
  const [head, kind, a, b] = m;
  const first = Number(a);
  const last = b === undefined ? first : Number(b);
  if (first > last || last > doc.lines || first < (kind === "AFTER" ? 0 : 1) || last - first >= MAX_OLD) return null;
  let lines = text.slice(head.length).replace(/\n+$/, "").split("\n");
  if (lines[0]?.startsWith("```")) lines = lines.slice(1);
  // Copied with the numbers it was shown with.
  if (lines.every((l) => /^\s*\d+\| ?/.test(l))) lines = lines.map((l) => l.replace(/^\s*\d+\| ?/, ""));
  if (lines.length > MAX_NEW) return null;
  const insert = lines.join("\n");

  const here = edits.filter((e) => e.file === null).flatMap((e) => e.hunks);
  if (kind === "DELETE") {
    // Not what was only just written.
    if (here.some((h) => h.to >= first && h.from <= last)) return null;
    const to = doc.line(last).to;
    return last < doc.lines ? { from: doc.line(first).from, to: to + 1, insert: "" } : { from: Math.max(0, doc.line(first).from - 1), to, insert: "" };
  }
  if (!insert.trim()) return null;
  if (kind === "AFTER") {
    const near = [1, 2, 3].map((i) => (first + i <= doc.lines ? doc.line(first + i).text : "")).join("\n");
    if (same(near.split("\n").slice(0, lines.length).join("\n"), insert)) return null;
    return first === 0 ? { from: 0, to: 0, insert: `${insert}\n` } : { from: doc.line(first).to, to: doc.line(first).to, insert: `\n${insert}` };
  }
  const from = doc.line(first).from;
  const to = doc.line(last).to;
  if (same(doc.sliceString(from, to), insert)) return null;
  // Taking an edit back.
  if (here.some((h) => h.old.length && h.to >= first && h.from <= last && h.old.some((o) => o.trim() && lines.some((l) => same(l, o))))) return null;
  return { from, to, insert };
}
