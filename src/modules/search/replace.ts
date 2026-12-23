// Replacing what the search view found. The preview, the edits and the check
// for files that changed since the search all come from the same matches.

import { expandReplacement } from "@/modules/workspace/replace";
import type { LspTextEdit } from "@/modules/lsp/lib/workspaceEdit";

export interface Replacement {
  matcher: RegExp;
  /** Regex searches expand $1, $& and \U…; plain ones insert the text as typed. */
  regex: boolean;
  template: string;
  preserveCase: boolean;
}

/** `text` written the way `matched` is: ALL CAPS, Capitalized, or as typed. */
export function likeMatch(matched: string, text: string): string {
  const letters = matched.replace(/[^\p{L}]/gu, "");
  if (!letters || !text) return text;
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return text.toUpperCase();
  const first = letters[0];
  if (first !== first.toLowerCase()) return text[0].toUpperCase() + text.slice(1);
  return text[0].toLowerCase() + text.slice(1);
}

export interface LineMatch {
  from: number;
  to: number;
  insert: string;
}

/** Every match in one line with what replaces it. */
export function lineMatches(line: string, r: Replacement): LineMatch[] {
  const re = new RegExp(r.matcher.source, r.matcher.flags.includes("g") ? r.matcher.flags : `${r.matcher.flags}g`);
  const out: LineMatch[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (!m[0]) {
      re.lastIndex++;
      continue;
    }
    const insert = expandReplacement(r.template, m, r.regex);
    out.push({ from: m.index, to: m.index + m[0].length, insert: r.preserveCase ? likeMatch(m[0], insert) : insert });
  }
  return out;
}

/** The search reads lines as the file has them, a "\r" at the end included. */
const bare = (line: string) => line.replace(/\r$/, "");

/**
 * Edits for the found lines of one file. A line that no longer reads as it did
 * in the results is left alone and counted in `stale`.
 */
export function fileEdits(text: string, found: readonly { line: number; text: string }[], r: Replacement): { edits: LspTextEdit[]; count: number; stale: number } {
  const lines = text.split("\n");
  const edits: LspTextEdit[] = [];
  let stale = 0;
  for (const h of found) {
    const now = lines[h.line - 1];
    if (now === undefined || bare(now) !== bare(h.text)) {
      stale++;
      continue;
    }
    for (const m of lineMatches(bare(now), r)) {
      edits.push({ range: { start: { line: h.line - 1, character: m.from }, end: { line: h.line - 1, character: m.to } }, newText: m.insert });
    }
  }
  return { edits, count: edits.length, stale };
}
