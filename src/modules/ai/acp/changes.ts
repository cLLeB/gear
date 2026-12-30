// What the agent changed on disk during the live conversation, so it can be
// reviewed and undone file by file. Only the content before the agent's first
// write is kept: undo goes back to how the file was before this chat touched it.

import { lineStats } from "@/modules/editor/lib/lineStats";

export type FileChange = {
  path: string;
  /** Content before the agent's first write; null when the agent created the file. */
  original: string | null;
  /** What the agent last wrote. */
  current: string;
};

export function recordWrite(list: FileChange[], path: string, original: string | null, content: string): FileChange[] {
  const i = list.findIndex((c) => c.path === path);
  if (i < 0) return [...list, { path, original, current: content }];
  const next = list.slice();
  next[i] = { ...next[i], current: content };
  return next;
}

/** Changes that still differ from the original (a write that put a file back drops out). */
export function effective(list: FileChange[]): FileChange[] {
  return list.filter((c) => c.original !== c.current);
}

export function changeStats(c: FileChange): { added: number; removed: number } {
  return lineStats(c.original ?? "", c.current);
}

export function totals(list: FileChange[]): { files: number; added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const c of list) {
    const s = changeStats(c);
    added += s.added;
    removed += s.removed;
  }
  return { files: list.length, added, removed };
}

export type EditTarget = { path: string; oldText?: string | null; newText?: string };

/** The files a tool call edits: its diffs, or its locations when it is an edit/delete/move. */
export function editTargets(update: { kind?: string | null; content?: unknown[] | null; locations?: { path: string }[] | null }): EditTarget[] {
  const out = new Map<string, EditTarget>();
  for (const c of update.content ?? []) {
    const d = c as { type?: string; path?: string; oldText?: string | null; newText?: string };
    if (d.type === "diff" && d.path) out.set(d.path, { path: d.path, oldText: d.oldText, newText: d.newText });
  }
  if (update.kind === "edit" || update.kind === "delete" || update.kind === "move")
    for (const l of update.locations ?? []) if (l.path && !out.has(l.path)) out.set(l.path, { path: l.path });
  return [...out.values()].filter((t) => !agentOwn(t.path));
}

/**
 * Files the agent keeps for itself (Claude Code's plans, memory and to-dos
 * under ~/.claude): not changes to the project, and never to be undone.
 */
export const agentOwn = (path: string) => /[\\/]\.claude[\\/](?:plans|projects|todos|memory|tasks|shell-snapshots)[\\/]/i.test(path);

/**
 * The file's content from before the edit. The snapshot is read when the tool
 * call is announced, which can be just after the agent already wrote it; the
 * diff then tells what it was.
 */
export function originalFrom(disk: string | null, t: EditTarget): string | null {
  if (disk === null) return null;
  if (t.newText === undefined) return disk;
  if (t.oldText == null || t.oldText === "") return disk === t.newText ? null : disk;
  // The new text is already there: the edit landed before the snapshot.
  if (t.newText !== "" && disk.includes(t.newText)) return disk.replace(t.newText, t.oldText);
  return disk;
}
