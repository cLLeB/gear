import type { TimelineEvent } from "./api";

const norm = (p: string) => p.replace(/\\/g, "/");
/** Windows drive paths compare case-insensitively; POSIX ones don't. */
const keyOf = (p: string) => {
  const n = norm(p);
  return /^[a-zA-Z]:\//.test(n) ? n.toLowerCase() : n;
};

/**
 * One row per file: the same file can be recorded with either slash (an
 * editor save and an agent's write), which listed it twice. The latest edit wins.
 */
export function dedupeByFile(events: readonly TimelineEvent[]): TimelineEvent[] {
  const latest = new Map<string, TimelineEvent>();
  for (const e of events) {
    if (!e.file_path) continue;
    const k = keyOf(e.file_path);
    const prev = latest.get(k);
    if (!prev || e.ts > prev.ts) latest.set(k, e);
  }
  return [...latest.values()].sort((a, b) => b.ts - a.ts);
}

/** The file name and its folder relative to the workspace, for a row that can be read at a glance. */
export function fileLabel(path: string, workspaceRoot: string | null): { name: string; dir: string } {
  const n = norm(path);
  const name = n.split("/").pop() ?? n;
  let rel = n;
  if (workspaceRoot) {
    const root = norm(workspaceRoot).replace(/\/+$/, "");
    if (keyOf(n).startsWith(`${keyOf(root)}/`)) rel = n.slice(root.length + 1);
  }
  const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  return { name, dir };
}
