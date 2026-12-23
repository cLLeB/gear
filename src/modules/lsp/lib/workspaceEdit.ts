// Edits a language server asks for across the project (a rename, a quick
// fix): files open in an editor are changed there, the rest on disk.

import { undo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { native } from "@/modules/ai/lib/native";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { editorFile, editorViewForPath } from "@/modules/editor/lib/activeEditor";
import { fileUriToPath, uriKey } from "./uri";

type Pos = { line: number; character: number };
export type LspTextEdit = { range: { start: Pos; end: Pos }; newText: string };
export type LspWorkspaceEdit = {
  changes?: Record<string, LspTextEdit[]>;
  documentChanges?: ({ textDocument: { uri: string }; edits: LspTextEdit[] } | { kind: string; uri?: string })[];
};

export type FileEdits = { path: string; edits: LspTextEdit[]; create?: boolean };

/** Text edits per file, and whether the edit also wants files moved or deleted. */
export function editsByFile(edit: LspWorkspaceEdit): { files: FileEdits[]; fileOperations: boolean } {
  const files = new Map<string, FileEdits>();
  let fileOperations = false;
  const add = (uri: string, edits: LspTextEdit[]) => {
    const path = fileUriToPath(uri);
    if (path === null || !edits.length) return;
    const k = uriKey(uri);
    const have = files.get(k);
    if (have) have.edits.push(...edits);
    else files.set(k, { path, edits: [...edits] });
  };
  // Servers that send both mean the same edits twice; documentChanges wins.
  if (edit.documentChanges?.length) {
    for (const c of edit.documentChanges) {
      if ("textDocument" in c) add(c.textDocument.uri, c.edits);
      else if (c.kind === "create" && c.uri && fileUriToPath(c.uri)) files.set(uriKey(c.uri), { path: fileUriToPath(c.uri)!, edits: [], create: true });
      else fileOperations = true;
    }
  } else for (const [uri, edits] of Object.entries(edit.changes ?? {})) add(uri, edits);
  return { files: [...files.values()], fileOperations };
}

/** Edits as sorted offsets into `text`; throws when they don't fit it. */
export function toChanges(text: string, edits: readonly LspTextEdit[]): { from: number; to: number; insert: string }[] {
  const starts = [0];
  for (const m of text.matchAll(/\r\n|\r|\n/g)) starts.push(m.index + m[0].length);
  const at = (p: Pos) => {
    // One past the last line is how servers say "the end of the file".
    if (p.line >= starts.length) return text.length;
    const next = p.line + 1 < starts.length ? starts[p.line + 1] : text.length + 1;
    let end = next - 1;
    if (p.line + 1 < starts.length && text[end] === "\n" && text[end - 1] === "\r") end--;
    return Math.min(starts[p.line] + p.character, end);
  };
  const crlf = text.includes("\r\n");
  const out = edits
    .map((e, i) => ({ i, from: at(e.range.start), to: at(e.range.end), insert: crlf ? e.newText.replace(/\r?\n/g, "\r\n") : e.newText.replace(/\r\n/g, "\n") }))
    .sort((a, b) => a.from - b.from || a.to - b.to || a.i - b.i);
  for (let i = 0; i < out.length; i++) if (out[i].to < out[i].from || (i && out[i].from < out[i - 1].to)) throw new Error("The language server sent edits that overlap");
  return out.map(({ from, to, insert }) => ({ from, to, insert }));
}

export function applyChanges(text: string, changes: readonly { from: number; to: number; insert: string }[]): string {
  let out = "";
  let at = 0;
  for (const c of changes) {
    out += text.slice(at, c.from) + c.insert;
    at = c.to;
  }
  return out + text.slice(at);
}

type Planned = { path: string; view: EditorView; changes: ReturnType<typeof toChanges>; wasClean: boolean } | { path: string; view: null; before: string | null; after: string };

const putBack = (p: { path: string; before: string | null }) => (p.before === null ? invoke("fs_delete", { path: p.path, workspace: currentWorkspaceEnv() }) : native.writeFile(p.path, p.before, "user"));

const name = (p: string) => p.split(/[\\/]/).pop() ?? p;
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type EditOutcome =
  | { kind: "none" }
  | { kind: "failed"; why: string }
  /** `justHere`: only the one open editor changed, and nothing was saved. */
  | { kind: "done"; paths: string[]; unsaved: string[]; justHere: boolean; undo: () => Promise<string[]> };

/**
 * Apply an edit everywhere it reaches. Every file is read and worked out
 * before the first is changed, so a problem leaves the project as it was.
 */
export async function applyEditQuietly(raw: unknown, opts: { save?: boolean; before?: (path: string, text: string) => void } = {}): Promise<EditOutcome> {
  const { files, fileOperations } = editsByFile((raw ?? {}) as LspWorkspaceEdit);
  if (fileOperations) return { kind: "failed", why: "The language server also wants to move or delete files, which Gear can't do for it. Nothing was changed." };
  if (!files.length) return { kind: "none" };
  const plan: Planned[] = [];
  try {
    for (const f of files) {
      const view = editorViewForPath(f.path);
      if (view) {
        plan.push({ path: f.path, view, changes: toChanges(view.state.doc.toString(), f.edits), wasClean: editorFile(view)?.isDirty() === false });
        continue;
      }
      if (f.create) {
        if (await native.readFile(f.path).then(() => true, () => false)) throw new Error(`${name(f.path)} already exists`);
        plan.push({ path: f.path, view: null, before: null, after: applyChanges("", toChanges("", f.edits)) });
        continue;
      }
      const r = await native.readFile(f.path);
      if (r.kind !== "text") throw new Error(`${name(f.path)} can't be edited`);
      plan.push({ path: f.path, view: null, before: r.content, after: applyChanges(r.content, toChanges(r.content, f.edits)) });
    }
  } catch (e) {
    return { kind: "failed", why: `${why(e)}. Nothing was changed.` };
  }
  if (opts.before) for (const p of plan) if (p.view || p.before !== null) opts.before(p.path, p.view ? p.view.state.doc.toString() : p.before!);
  const written: Extract<Planned, { view: null }>[] = [];
  try {
    for (const p of plan) {
      if (p.view) continue;
      await native.writeFile(p.path, p.after, "user");
      written.push(p);
    }
  } catch (e) {
    for (const p of written) await putBack(p).catch(() => {});
    return { kind: "failed", why: `${why(e)}. The other files were put back.` };
  }
  const open = plan.flatMap((p) => (p.view ? [p] : []));
  for (const p of open) p.view.dispatch({ changes: p.changes, userEvent: "input.lsp" });
  const docs = open.map((p) => p.view.state.doc);
  const justHere = plan.length === 1 && open.length === 1 && !opts.save; // undo with Ctrl+Z, saved when the user saves
  // The files on disk are changed already: save the open ones that had nothing unsaved, so the project isn't half done.
  if (!justHere) for (const p of open) if (p.wasClean) await editorFile(p.view)?.save().catch(() => {});
  return { kind: "done", paths: plan.map((p) => p.path), unsaved: open.filter((p) => !p.wasClean).map((p) => p.path), justHere, undo: () => undoEdit(written, open, docs) };
}

/** The same with its result said to the user. False only when there was nothing to change. */
export async function applyWorkspaceEdit(raw: unknown, what: string): Promise<boolean> {
  const r = await applyEditQuietly(raw);
  if (r.kind === "none") return false;
  if (r.kind === "failed") {
    toast.error(`${what} failed`, { description: r.why });
    return true;
  }
  if (r.justHere) return true;
  toast.success(`${what}: ${r.paths.length} files changed`, {
    description: r.unsaved.length ? `${r.unsaved.map(name).join(", ")} had unsaved changes: save ${r.unsaved.length === 1 ? "it" : "them"} to finish.` : r.paths.map(name).slice(0, 6).join(", ") + (r.paths.length > 6 ? "…" : ""),
    duration: 10_000,
    action: {
      label: "Undo",
      onClick: () =>
        void r.undo().then((left) => {
          if (left.length) toast.warning(`Not undone, because they changed since: ${left.map(name).join(", ")}`);
          else toast.success("Undone");
        }),
    },
  });
  return true;
}

/** Puts everything back; the files it had to leave, because they changed since. */
async function undoEdit(written: Extract<Planned, { view: null }>[], open: Extract<Planned, { view: EditorView }>[], docs: readonly unknown[]): Promise<string[]> {
  const left: string[] = [];
  for (const p of written) {
    // The user may have opened or changed it since.
    const now = await native.readFile(p.path).catch(() => null);
    if (now?.kind === "text" && now.content === p.after) await putBack(p).catch(() => left.push(p.path));
    else left.push(p.path);
  }
  for (const [i, p] of open.entries()) {
    if (!p.view.dom.isConnected || p.view.state.doc !== docs[i]) {
      left.push(p.path);
      continue;
    }
    undo(p.view);
    if (p.wasClean) await editorFile(p.view)?.save().catch(() => {});
  }
  return left;
}
