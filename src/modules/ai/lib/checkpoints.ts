// Checkpoints for every AI in Gear - its own agent, Claude Code, Codex, Gemini
// CLI. Each message you send starts a turn; the first time an AI changes a
// file during that turn, the file's content from before is kept. Restoring to
// a message puts every file changed since then back as it was, and deletes
// files the AI created. The writes go through Gear, so Rewind records the
// restore too and it can be undone.

import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { getLaunchDir } from "@/lib/launchDir";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { aiEditRestored } from "./aiEdits";
import { isCopyPath } from "./isolated";

type Before = { path: string; content: string | null };
type Turn = { id: number; ts: number; files: Map<string, Before> };

/** Windows paths compare without case or slash direction. */
export const pathKey = (p: string) => {
  const n = p.replace(/\\/g, "/");
  return /^[a-zA-Z]:\//.test(n) ? n.toLowerCase() : n;
};

let turns: Turn[] = [];
let seq = 0;
/** Paths whose "before" is being read for the current turn (reads are async). */
let claimed = new Set<string>();

/** Bumped when checkpoints change, so the UI knows which messages can restore. */
export const useCheckpoints = create<{ version: number }>(() => ({ version: 0 }));
const changed = () => useCheckpoints.setState((s) => ({ version: s.version + 1 }));

/** A message was sent: changes from now on belong to a new turn. */
export function startTurn(): number {
  turns.push({ id: ++seq, ts: Date.now(), files: new Map() });
  claimed = new Set();
  return seq;
}

const current = () => turns[turns.length - 1];

/** True the first time a path is seen in the current turn (so its "before" is read once). */
export function claim(path: string): boolean {
  if (!current() || isCopyPath(path)) return false;
  const k = pathKey(path);
  if (claimed.has(k) || current().files.has(k)) return false;
  claimed.add(k);
  return true;
}

/** The content a file had before the AI first changed it in this turn (null: it didn't exist). */
export function noteBefore(path: string, content: string | null): void {
  const turn = current();
  if (!turn || isCopyPath(path)) return;
  const k = pathKey(path);
  if (turn.files.has(k)) return;
  turn.files.set(k, { path, content });
  changed();
}

/** Each file changed at or after turn `id`, with its content from before the earliest such turn. */
export function filesSince(id: number): Before[] {
  const out = new Map<string, Before>();
  for (const t of turns) {
    if (t.id < id) continue;
    for (const [k, b] of t.files) if (!out.has(k)) out.set(k, b);
  }
  return [...out.values()];
}

/** The turn the last sent message started (0 before any). */
export const currentTurn = (): number => current()?.id ?? 0;

/** Paths an AI changed during one turn. */
export function filesInTurn(id: number): string[] {
  return [...(turns.find((t) => t.id === id)?.files.values() ?? [])].map((f) => f.path);
}

export function hasChangesSince(id: number): boolean {
  return turns.some((t) => t.id >= id && t.files.size > 0);
}

/** Put every file back as it was before turn `id`. Returns the number of files restored. */
export async function restoreTo(id: number): Promise<number> {
  const files = filesSince(id);
  const workspace = currentWorkspaceEnv();
  for (const f of files) {
    if (f.content === null) await invoke("fs_delete", { path: f.path, workspace }).catch(() => {});
    else {
      // Its folder may have been deleted or moved with it.
      const folder = f.path.replace(/[\\/][^\\/]*$/, "");
      if (folder && folder !== f.path) await invoke("fs_create_dir", { path: folder, workspace }).catch(() => {});
      await invoke("fs_write_file", { path: f.path, content: f.content, workspace, source: "rewind", workspaceRoot: getLaunchDir() ?? null });
    }
    aiEditRestored(f.path, f.content);
  }
  // Those turns are undone; earlier checkpoints stay.
  turns = turns.filter((t) => t.id < id);
  claimed = new Set();
  changed();
  return files.length;
}

/** For tests. */
export function resetCheckpoints(): void {
  turns = [];
  seq = 0;
  claimed = new Set();
}
