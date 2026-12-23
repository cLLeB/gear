// Find in files: the pattern sent to the workspace grep from the search
// view's toggles, the hits grouped by file, and the match ranges to highlight.

import type { GrepHit } from "@/modules/ai/lib/native";
import { matchGlob } from "@/lib/lang/glob";

export interface SearchOptions {
  text: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface BuiltQuery {
  pattern: string;
  caseInsensitive: boolean;
  /** For highlighting matches in result lines. */
  matcher: RegExp;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The grep pattern for these options, or an error message for an invalid regex. */
export function buildQuery(o: SearchOptions): BuiltQuery | { error: string } | null {
  if (!o.text) return null;
  let body = o.regex ? o.text : escapeRegex(o.text);
  if (o.wholeWord) body = `\\b(?:${body})\\b`;
  try {
    return { pattern: body, caseInsensitive: !o.matchCase, matcher: new RegExp(body, o.matchCase ? "g" : "gi") };
  } catch (e) {
    return { error: e instanceof Error ? e.message.replace(/^Invalid regular expression: (\/.*\/[a-z]*: )?/, "") : String(e) };
  }
}

export interface FileGroup {
  path: string;
  rel: string;
  hits: GrepHit[];
}

/** Hits grouped by file, by path and line: grep walks folders in parallel, in no fixed order. */
export function groupHits(hits: GrepHit[]): FileGroup[] {
  const m = new Map<string, FileGroup>();
  for (const h of hits) {
    const g = m.get(h.path) ?? { path: h.path, rel: h.rel, hits: [] };
    g.hits.push(h);
    m.set(h.path, g);
  }
  for (const g of m.values()) g.hits.sort((a, b) => a.line - b.line);
  return [...m.values()].sort((a, b) => a.rel.localeCompare(b.rel));
}

/** [start, end) ranges of the matches in `line`, for highlighting. */
export function matchRanges(line: string, matcher: RegExp, limit = 20): [number, number][] {
  const re = new RegExp(matcher.source, matcher.flags.includes("g") ? matcher.flags : `${matcher.flags}g`);
  const out: [number, number][] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) && out.length < limit) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

/**
 * Globs for the search: a folder or file name matches wherever it is, as in
 * VS Code's boxes, and the ones to leave out start with "!".
 */
export function globsFor(include: string, exclude: string): string[] {
  const spread = (g: string): string[] => {
    const clean = g.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/\/+$/, "");
    if (!clean) return [];
    const own = clean.startsWith("**/") ? [clean] : [clean, `**/${clean}`];
    // Without a wildcard in its last part it may name a folder.
    return /[*?[{]/.test(clean.slice(clean.lastIndexOf("/") + 1)) ? own : [...own, ...own.map((o) => `${o}/**`)];
  };
  return [...parseGlobs(include).flatMap(spread), ...parseGlobs(exclude).flatMap(spread).map((g) => `!${g}`)];
}

/** Whether a path passes the globs of `globsFor`. */
export function matchesGlobs(rel: string, globs: readonly string[]): boolean {
  const test = (g: string) => {
    try {
      return matchGlob(g, rel);
    } catch {
      return false;
    }
  };
  const inside = globs.filter((g) => !g.startsWith("!"));
  if (inside.length && !inside.some(test)) return false;
  return !globs.some((g) => g.startsWith("!") && test(g.slice(1)));
}

/** Comma-separated globs from the include and exclude boxes, `{a,b}` kept whole. */
export function parseGlobs(input: string): string[] {
  return input
    .split(/,(?![^{]*\})/)
    .map((g) => g.trim())
    .filter(Boolean);
}
