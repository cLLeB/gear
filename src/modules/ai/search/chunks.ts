// Cuts files and pages into passages of a screenful, where the text itself
// has a break: before a declaration or a heading, or at an empty line.

import type { Passage } from "./rank";

const LINES = 60;
const LEAST = 12;
const CHARS = 3_000;

const STARTS = /^(?:(?:export|public|private|protected|internal|static|abstract|async|final|pub(?:\([\w:]+\))?|default|declare)\s+)*(?:function|class|interface|type|enum|struct|trait|impl|mod|fn|def|func|module|protocol|object|record|namespace|const|let|var|describe|it|test)\b|^#{1,4} |^@\w|^\w[\w\s*&<>:,]*\([^;]*\)\s*\{?$/;

/** How good a place this line is to begin a passage. */
function quality(lines: readonly string[], i: number): number {
  if (STARTS.test(lines[i])) return lines[i - 1]?.trim() ? 3 : 4;
  if (!lines[i - 1]?.trim() && lines[i].trim() && !/^[\s})\]]/.test(lines[i])) return 2;
  return !lines[i - 1]?.trim() ? 1 : 0;
}

export function chunk(source: string, text: string, title?: string): Passage[] {
  const lines = text.split(/\r?\n/);
  const out: Passage[] = [];
  let from = 0;
  while (from < lines.length) {
    let end = from;
    let size = 0;
    while (end < lines.length && end - from < LINES && (size + lines[end].length <= CHARS || end === from)) size += lines[end++].length + 1;
    if (end < lines.length) {
      let best = end;
      let rank = 0;
      for (let i = end; i > from + LEAST; i--) {
        const q = quality(lines, i);
        // Ties go to the later one, which keeps passages long.
        if (q > rank) [best, rank] = [i, q];
      }
      end = best;
    }
    const body = lines.slice(from, end).join("\n").slice(0, CHARS * 2);
    if (/[\p{L}\p{N}]/u.test(body)) out.push({ source, ...(title ? { title } : {}), from: from + 1, to: end, text: body });
    from = end;
  }
  return out;
}
