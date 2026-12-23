// Running a search and replacing its results, open editors included.

import { type GrepHit, type GrepResponse, native } from "@/modules/ai/lib/native";
import { dirtyEditors, editorViewForPath } from "@/modules/editor/lib/activeEditor";
import { applyEditQuietly, type EditOutcome, type LspTextEdit } from "@/modules/lsp/lib/workspaceEdit";
import { pathToFileUri } from "@/modules/lsp/lib/uri";
import { type BuiltQuery, type FileGroup, globsFor, matchesGlobs } from "./query";
import { fileEdits, type Replacement } from "./replace";

export const MAX_RESULTS = 2000;

const norm = (p: string) => p.replace(/\\/g, "/");
const key = (p: string) => norm(p).toLowerCase();

/** Path under `root`, or null for a file outside it. */
function relativeTo(root: string, path: string): string | null {
  const base = `${norm(root).replace(/\/+$/, "")}/`;
  return key(path).startsWith(base.toLowerCase()) ? norm(path).slice(base.length) : null;
}

/** Results for files with unsaved edits come from the editor, not from disk. */
export function withUnsaved(res: GrepResponse, open: readonly { path: string; text: string }[], root: string, q: BuiltQuery, globs: readonly string[]): GrepResponse {
  const docs = open.flatMap((d) => {
    const rel = relativeTo(root, d.path);
    return rel === null || !matchesGlobs(rel, globs) ? [] : [{ ...d, rel }];
  });
  if (!docs.length) return res;
  const taken = new Set(docs.map((d) => key(d.path)));
  const hits: GrepHit[] = res.hits.filter((h) => !taken.has(key(h.path)));
  for (const d of docs) {
    for (const [i, text] of d.text.split("\n").entries()) {
      q.matcher.lastIndex = 0;
      if (q.matcher.test(text)) hits.push({ path: norm(d.path), rel: d.rel, line: i + 1, text });
    }
  }
  return { ...res, hits };
}

export async function runSearch(root: string, q: BuiltQuery, include: string, exclude: string): Promise<GrepResponse> {
  const globs = globsFor(include, exclude);
  const res = await native.grep({ pattern: q.pattern, root, glob: globs.length ? globs : undefined, caseInsensitive: q.caseInsensitive, maxResults: MAX_RESULTS, hidden: true });
  return withUnsaved(res, dirtyEditors(), root, q, globs);
}

export type ReplaceOutcome = EditOutcome & { count: number; stale: number };

/** Replaces the given results everywhere, or changes nothing at all. */
export async function replaceHits(groups: readonly FileGroup[], r: Replacement): Promise<ReplaceOutcome> {
  const changes: Record<string, LspTextEdit[]> = {};
  let count = 0;
  let stale = 0;
  for (const g of groups) {
    const view = editorViewForPath(g.path);
    let text = view?.state.doc.toString();
    if (text === undefined) {
      const read = await native.readFile(g.path).catch(() => null);
      if (read?.kind === "text") text = read.content;
    }
    if (text === undefined) {
      stale += g.hits.length;
      continue;
    }
    const e = fileEdits(text, g.hits, r);
    stale += e.stale;
    count += e.count;
    if (e.edits.length) changes[pathToFileUri(g.path)] = e.edits;
  }
  return { ...(await applyEditQuietly({ changes })), count, stale };
}
