// File names the AI writes as inline code ("src/app.ts:42", "calc.py"),
// matched against the workspace's files so they can be opened from the chat.

import { invoke } from "@tauri-apps/api/core";
import { currentWorkspaceEnv } from "@/modules/workspace";

export interface FileIndex {
  /** Workspace-relative paths, forward slashes, lower case → as listed. */
  paths: Map<string, string>;
  /** File name, lower case → every path with it. */
  names: Map<string, string[]>;
}

export function indexFiles(files: readonly string[]): FileIndex {
  const paths = new Map<string, string>();
  const names = new Map<string, string[]>();
  for (const f of files) {
    const p = f.replace(/\\/g, "/");
    paths.set(p.toLowerCase(), p);
    const name = (p.split("/").pop() ?? p).toLowerCase();
    names.set(name, [...(names.get(name) ?? []), p]);
  }
  return { paths, names };
}

const REF = /^(.+?\.[A-Za-z0-9]{1,10})(?::(\d+)(?::\d+)?(?:-\d+)?|#L(\d+)(?:-L?\d+)?)?$/;

/**
 * The file `text` names, if it is one of the workspace's: a path from the
 * root (or absolute under it), or a bare name only one file has.
 */
export function resolveFileRef(text: string, index: FileIndex, root: string | null): { path: string; line?: number } | null {
  const t = text.trim();
  if (t.length > 300 || /\s/.test(t)) return null;
  const m = REF.exec(t);
  if (!m) return null;
  const line = m[2] ? Number(m[2]) : m[3] ? Number(m[3]) : undefined;
  let p = m[1].replace(/\\/g, "/").replace(/^\.\//, "");
  const r = (root ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (r && p.toLowerCase().startsWith(`${r.toLowerCase()}/`)) p = p.slice(r.length + 1);
  const exact = index.paths.get(p.toLowerCase());
  if (exact) return { path: exact, line };
  if (p.includes("/")) return null;
  const same = index.names.get(p.toLowerCase());
  return same?.length === 1 ? { path: same[0], line } : null;
}

const CACHE_MS = 60_000;
const indexes = new Map<string, { at: number; index: Promise<FileIndex> }>();

/** The workspace's files, listed at most once a minute. */
export function fileIndex(root: string): Promise<FileIndex> {
  const hit = indexes.get(root);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.index;
  const index = invoke<{ files: string[] }>("fs_list_files", { root, workspace: currentWorkspaceEnv() }).then((r) => indexFiles(r.files));
  index.catch(() => indexes.delete(root));
  indexes.set(root, { at: Date.now(), index });
  return index;
}
