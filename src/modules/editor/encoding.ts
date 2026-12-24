// The encoding of each open file: shown in the status bar, and changed by
// reading the file again or by saving it in another one.

import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { create } from "zustand";
import { currentWorkspaceEnv } from "@/modules/workspace";

/** Labels as the backend knows them. */
export const ENCODINGS: { label: string; note?: string }[] = [
  { label: "UTF-8" },
  { label: "UTF-8 with BOM" },
  { label: "UTF-16 LE" },
  { label: "UTF-16 BE" },
  { label: "windows-1252", note: "Western" },
  { label: "windows-1250", note: "Central European" },
  { label: "ISO-8859-2", note: "Central European" },
  { label: "windows-1251", note: "Cyrillic" },
  { label: "KOI8-R", note: "Russian" },
  { label: "windows-1253", note: "Greek" },
  { label: "windows-1254", note: "Turkish" },
  { label: "windows-1255", note: "Hebrew" },
  { label: "windows-1256", note: "Arabic" },
  { label: "windows-1257", note: "Baltic" },
  { label: "windows-1258", note: "Vietnamese" },
  { label: "windows-874", note: "Thai" },
  { label: "Shift_JIS", note: "Japanese" },
  { label: "EUC-JP", note: "Japanese" },
  { label: "gb18030", note: "Chinese, simplified" },
  { label: "Big5", note: "Chinese, traditional" },
  { label: "EUC-KR", note: "Korean" },
  { label: "macintosh", note: "Old Mac" },
];

const key = (path: string) => path.replace(/\\/g, "/").toLowerCase();

const useEncodings = create<{ of: Record<string, string> }>(() => ({ of: {} }));

export const useEncoding = (path: string | null | undefined): string | null => useEncodings((s) => (path ? (s.of[key(path)] ?? null) : null));

/** `encoding` as a read reported it; nothing means UTF-8. */
export function noteEncoding(path: string, encoding: string | undefined): void {
  const label = encoding ?? "UTF-8";
  if (useEncodings.getState().of[key(path)] !== label) useEncodings.setState((s) => ({ of: { ...s.of, [key(path)]: label } }));
}

/** What an open document does when its encoding is changed. */
export interface EncodingTarget {
  isDirty: () => boolean;
  reload: () => void;
  /** Writes the buffer, changed or not. */
  write: () => Promise<void>;
}
const targets = new Map<string, Set<EncodingTarget>>();

export function registerEncodingTarget(path: string, t: EncodingTarget): () => void {
  const k = key(path);
  const all = targets.get(k) ?? new Set();
  targets.set(k, all.add(t));
  return () => {
    all.delete(t);
    if (!all.size) targets.delete(k);
  };
}

const setEncoding = (path: string, encoding: string | null) => invoke<void>("fs_set_encoding", { path, encoding, workspace: currentWorkspaceEnv() });

/** Reads the file again as `encoding`. Refused with unsaved changes, and when the file can't be in that encoding. */
export async function reopenWithEncoding(path: string, encoding: string): Promise<void> {
  const open = [...(targets.get(key(path)) ?? [])];
  if (open.some((t) => t.isDirty())) return void toast.error("Save or undo your changes first", { description: "Reading the file again would lose them." });
  try {
    await setEncoding(path, encoding);
    const r = await invoke<{ kind: string; encoding?: string }>("fs_read_file", { path, workspace: currentWorkspaceEnv(), force: true });
    if ((r.encoding ?? "UTF-8") !== encoding) {
      await setEncoding(path, null);
      return void toast.error(`This file isn't ${encoding}`, { description: "Some of its bytes mean nothing in that encoding." });
    }
    for (const t of open) t.reload();
  } catch (e) {
    toast.error("Couldn't read the file again", { description: String(e) });
  }
}

/** Saves the file, with any unsaved changes, in `encoding`. */
export async function saveWithEncoding(path: string, encoding: string): Promise<void> {
  const open = [...(targets.get(key(path)) ?? [])];
  const from = open.find((t) => t.isDirty()) ?? open[0];
  if (!from) return;
  const was = useEncodings.getState().of[key(path)] ?? null;
  try {
    await setEncoding(path, encoding);
    await from.write();
    noteEncoding(path, encoding);
    toast.success(`Saved as ${encoding}`);
  } catch (e) {
    await setEncoding(path, was).catch(() => {});
    toast.error(`Couldn't save as ${encoding}`, { description: String(e) });
  }
}
