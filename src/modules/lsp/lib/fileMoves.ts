// Files that move take their imports with them: before a rename or a move,
// the language server says what has to change in the files that point there
// (and in the moved file itself), and that is saved along with it.

import { toast } from "sonner";
import { native } from "@/modules/ai/lib/native";
import { editorViewForPath } from "@/modules/editor/lib/activeEditor";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { getFeature } from "@/modules/settings/useFeature";
import { serverForLanguage } from "./presets";
import { withServersOf } from "./sessionManager";
import { pathToFileUri } from "./uri";
import { applyEditQuietly, type EditOutcome } from "./workspaceEdit";

export type Move = { from: string; to: string };

const extOf = (p: string) => /\.([^./\\]+)$/.exec(p)?.[1].toLowerCase() ?? "";
const nameOf = (p: string) => p.split(/[\\/]/).pop() ?? p;

function served(path: string): boolean {
  const { lspCustomServers, lspActivation } = usePreferencesStore.getState();
  const s = serverForLanguage(extOf(path), lspCustomServers, lspActivation);
  return !!s && lspActivation[s.id] === "enabled";
}

/** A file the language server can read: one of those moving, or one inside a folder that moves. */
async function sampleOf(moves: readonly Move[]): Promise<{ path: string; langId: string; text: string } | null> {
  const read = async (path: string) => {
    const open = editorViewForPath(path)?.state.doc.toString();
    if (open !== undefined) return { path, langId: extOf(path), text: open };
    const r = await native.readFile(path).catch(() => null);
    return r?.kind === "text" ? { path, langId: extOf(path), text: r.content } : null;
  };
  let folders: string[] = [];
  for (const { from } of moves) {
    if (served(from)) {
      const s = await read(from);
      if (s) return s;
    }
    folders.push(from);
  }
  for (let depth = 0, left = 60; depth < 4 && folders.length; depth++) {
    const next: string[] = [];
    for (const dir of folders) {
      if (left-- <= 0) return null;
      const entries = await native.readDir(dir).catch(() => []);
      for (const e of entries) {
        const p = `${dir.replace(/[\\/]+$/, "")}/${e.name}`;
        if (e.kind === "dir") {
          if (e.name !== "node_modules") next.push(p);
        } else if (served(p)) {
          const s = await read(p);
          if (s) return s;
        }
      }
    }
    folders = next;
  }
  return null;
}

export type ImportsUpdate = {
  /** Files whose imports changed, the moved ones not counted. */
  files: string[];
  unsaved: string[];
  /** Why imports were left as they are, when that isn't simply "nothing points there". */
  problem: string | null;
  undo: () => Promise<void>;
};
const NOTHING: ImportsUpdate = { files: [], unsaved: [], problem: null, undo: async () => {} };

async function updateImports(moves: readonly Move[], before?: Before): Promise<ImportsUpdate> {
  if (!getFeature("explorer.updateImports") || !moves.length) return NOTHING;
  const uris = moves.map((m) => ({ oldUri: pathToFileUri(m.from), newUri: pathToFileUri(m.to) }));
  let waiting: string | number | undefined;
  const slow = setTimeout(() => {
    waiting = toast.loading("Finding what imports it…");
  }, 700);
  const done: Extract<EditOutcome, { kind: "done" }>[] = [];
  let problem: string | null = null;
  try {
    const sample = await sampleOf(moves);
    const edits = await withServersOf(moves.map((m) => m.from), sample, (c) => c.willRenameFiles(uris).catch((e: unknown) => ({ failed: String((e as { message?: unknown } | null)?.message ?? e) })));
    for (const e of edits) {
      if (e && typeof e === "object" && "failed" in e) {
        problem = String(e.failed);
        continue;
      }
      const r = await applyEditQuietly(e, { save: true, before });
      if (r.kind === "done") done.push(r);
      else if (r.kind === "failed") problem = r.why;
    }
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  } finally {
    clearTimeout(slow);
    if (waiting !== undefined) toast.dismiss(waiting);
  }
  const inside = (p: string) => moves.some((m) => p === m.from || p.toLowerCase().startsWith(`${m.from.replace(/\\/g, "/").toLowerCase()}/`) || p.toLowerCase() === m.from.replace(/\\/g, "/").toLowerCase());
  return {
    files: [...new Set(done.flatMap((d) => d.paths))].filter((p) => !inside(p)),
    unsaved: [...new Set(done.flatMap((d) => d.unsaved))],
    problem,
    undo: async () => {
      for (const d of done.reverse()) await d.undo();
    },
  };
}

/** Told of each file whose imports are about to change, and its text. */
export type Before = (path: string, text: string) => void;

/** Do a move with the imports it breaks fixed first. A move that fails puts them back. */
export async function withImports<T>(moves: readonly Move[], move: () => Promise<T>, before?: Before): Promise<{ result: T; imports: ImportsUpdate }> {
  const imports = await updateImports(moves, before);
  try {
    const result = await move();
    const uris = moves.map((m) => ({ oldUri: pathToFileUri(m.from), newUri: pathToFileUri(m.to) }));
    void withServersOf(moves.map((m) => m.to), null, async (c) => c.didRenameFiles(uris)).catch(() => {});
    return { result, imports };
  } catch (e) {
    await imports.undo();
    throw e;
  }
}

/** "Imports updated in 3 files", for the message that says something moved. */
export function importsNote(i: ImportsUpdate): string | undefined {
  if (i.problem) return `Imports weren't updated: ${i.problem}`;
  const unsaved = i.unsaved.length ? ` Save ${i.unsaved.map(nameOf).join(", ")} to finish.` : "";
  if (!i.files.length) return unsaved.trim() || undefined;
  return `Imports updated in ${i.files.length === 1 ? nameOf(i.files[0]) : `${i.files.length} files`}.${unsaved}`;
}
