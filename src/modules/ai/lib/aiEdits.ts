// What an AI wrote into files and nobody has looked at yet: Gear's own agent
// and the subscription agents alike. Per file, the text from before the first
// such edit; the editor shows the difference, to keep or undo change by
// change. Kept across restarts.

import { create } from "zustand";
import { currentTurn, pathKey } from "./checkpoints";
import { isCopyPath } from "./isolated";

export interface AiEdit {
  path: string;
  /** What the file held before; null when the AI created it. */
  original: string | null;
  /** What it holds since the last write that Gear knows of. */
  current: string;
  by: "gear" | "agent";
  /** Counts the AI's writes, so an open editor knows of a new one. */
  seq: number;
}

const STORE = "gear.aiEdits.v1";
const MAX_FILE = 200_000;
const MAX_ALL = 2_000_000;

export const lf = (s: string) => s.replace(/\r\n?/g, "\n");
/** `text` with the line breaks `like` has. */
export const breaksLike = (like: string, text: string) => (like.includes("\r\n") ? lf(text).replace(/\n/g, "\r\n") : text);

const load = (): AiEdit[] => {
  try {
    const list = JSON.parse(localStorage.getItem(STORE) ?? "[]") as AiEdit[];
    return Array.isArray(list) ? list.filter((e) => typeof e?.path === "string" && typeof e.current === "string") : [];
  } catch {
    return [];
  }
};

export const useAiEdits = create<{ files: AiEdit[] }>(() => ({ files: load() }));

let timer: ReturnType<typeof setTimeout> | undefined;
useAiEdits.subscribe(() => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    // The newest first, as far as there is room.
    let room = MAX_ALL;
    const keep = [...useAiEdits.getState().files].reverse().filter((e) => {
      const size = e.current.length + (e.original?.length ?? 0);
      return size <= MAX_FILE && (room -= size) > 0;
    });
    try {
      localStorage.setItem(STORE, JSON.stringify(keep.reverse()));
    } catch {
      /* storage full: they last until Gear closes */
    }
  }, 400);
});

export const aiEditOf = (path: string): AiEdit | undefined => {
  const k = pathKey(path);
  return useAiEdits.getState().files.find((e) => pathKey(e.path) === k);
};

const put = (edit: AiEdit) => useAiEdits.setState((s) => ({ files: [...s.files.filter((e) => pathKey(e.path) !== pathKey(edit.path)), edit] }));
/** No longer of interest: the file is back to how it was. */
export const forgetAiEdit = (path: string) => useAiEdits.setState((s) => ({ files: s.files.filter((e) => pathKey(e.path) !== pathKey(path)) }));

/** What a file held when its edits were last settled, for the turn that was in. */
const settled = new Map<string, { turn: number; text: string }>();
/** An agent tells what a file held before its turn: not the text to compare with once that turn's edits were already looked at. */
export const settledThisTurn = (path: string): string | undefined => {
  const s = settled.get(pathKey(path));
  return s && s.turn === currentTurn() ? s.text : undefined;
};

type Done = (path: string, current: string) => void;
const listeners = new Set<Done>();
/** Told when the last change to a file has been kept or undone. */
export function onAiEditSettled(f: Done): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

const started = Date.now();
let seq = started;
/** Known from before Gear was last started. */
export const wasLoaded = (e: AiEdit) => e.seq <= started;
/** An AI wrote a file. `before` only counts for the first edit since the file was last looked at. */
export function aiWrote(path: string, before: string | null, current: string, by: AiEdit["by"]): void {
  if (isCopyPath(path)) return;
  const known = aiEditOf(path);
  const original = known ? known.original : before;
  if (original !== null && lf(original) === lf(current)) return forgetAiEdit(path);
  put({ path: known?.path ?? path, original, current, by, seq: ++seq });
}

/** All of a file's changes were kept or undone. */
export function settleAiEdit(path: string, current?: string): void {
  const known = aiEditOf(path);
  if (!known) return;
  const text = current === undefined ? known.current : breaksLike(known.current, current);
  settled.set(pathKey(path), { turn: currentTurn(), text });
  forgetAiEdit(path);
  for (const f of listeners) f(known.path, text);
}

/** Some changes were kept, or the user edited the file too: compare with this from now on. */
export function rebaseAiEdit(path: string, original: string, current: string): void {
  const known = aiEditOf(path);
  if (!known || known.original === null) return;
  put({ ...known, original: breaksLike(known.original, original), current: breaksLike(known.current, current) });
}

/** Undoing "keep" brings the changes back. */
export function reopenAiEdit(path: string, original: string, current: string): void {
  if (!aiEditOf(path)) put({ path, original, current, by: "gear", seq: ++seq });
}

/** Something else put a file back (Restore, Undo all): null when it was deleted. */
export function aiEditRestored(path: string, content: string | null): void {
  const known = aiEditOf(path);
  if (!known) return;
  if (content === null || (known.original !== null && lf(known.original) === lf(content))) forgetAiEdit(path);
  else put({ ...known, current: content, seq: ++seq });
}
