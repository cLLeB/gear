// Moving, copying and deleting files for the agent. Text files are kept in
// the turn's checkpoint first, so "Restore to here" brings them back.

import { invoke } from "@tauri-apps/api/core";
import { tool } from "ai";
import { z } from "zod";
import { importsNote, withImports } from "@/modules/lsp/lib/fileMoves";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { claim, noteBefore } from "../lib/checkpoints";
import { native } from "../lib/native";
import { normalize } from "../lib/permissions";
import { checkReadableCanonical, checkWritableCanonical } from "../lib/security";
import { usePlanStore } from "../store/planStore";
import { asksFirst, resolvePath, type ToolContext } from "./context";

const MAX_KEPT = 400;
const slash = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
const parentOf = (p: string) => slash(p).split("/").slice(0, -1).join("/") || "/";
const nameOf = (p: string) => slash(p).split("/").pop() ?? p;
const PLANNING = { error: "Plan mode is on: moving, copying and deleting files waits until the plan is accepted. Describe it in your summary instead." };

type Kind = "file" | "dir";

async function kindOf(path: string): Promise<Kind | null> {
  const list = await native.readDirAll(parentOf(path)).catch(() => []);
  const want = normalize(path).split("/").pop();
  const e = list.find((x) => x.name === nameOf(path)) ?? list.find((x) => normalize(`${parentOf(path)}/${x.name}`).split("/").pop() === want);
  return e ? (e.kind === "dir" ? "dir" : "file") : null;
}

/** The files at or under a path; `all` is false when there are too many to keep. */
async function filesUnder(path: string, kind: Kind): Promise<{ files: string[]; all: boolean }> {
  if (kind === "file") return { files: [path], all: true };
  const r = await native.glob({ pattern: "**/*", root: path, maxResults: MAX_KEPT + 1 });
  return { files: r.hits.slice(0, MAX_KEPT).map((h) => h.path), all: !r.truncated && r.hits.length <= MAX_KEPT };
}

/** Keeps text files as they are now for a restore; how many could not be kept. */
async function keep(files: readonly string[]): Promise<number> {
  let lost = 0;
  for (const f of files) {
    const r = await native.readFile(f).catch(() => null);
    if (r?.kind === "text") {
      if (claim(f)) noteBefore(f, r.content);
    } else lost++;
  }
  return lost;
}

const without = (lost: number, all: boolean) => (!all ? "It held too many files to keep a copy of each, so a restore brings back only part of it." : lost ? `${lost} file${lost === 1 ? " that isn't" : "s that aren't"} text can't be brought back by a restore.` : undefined);

export function buildPathTools(ctx: ToolContext) {
  const place = async (path: string) => {
    const s = await checkWritableCanonical(resolvePath(path, ctx.getCwd()), native.canonicalize);
    if (!s.ok) throw new Error(s.reason);
    return s.canonical;
  };
  const guard = (path: string) => {
    const root = ctx.getWorkspaceRoot();
    const p = normalize(path);
    if (root && (p === normalize(root) || normalize(root).startsWith(`${p}/`))) throw new Error("that is the project's own folder");
    if (/(^|\/)\.git(\/|$)/.test(p)) throw new Error("the .git folder is left alone; use git");
  };
  const fail = (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) });

  return {
    move_path: tool({
      description: "Move or rename a file or folder. Imports that point to it are updated when a language server is running for it. Prefer this to a shell mv, which breaks them.",
      inputSchema: z.object({ from: z.string(), to: z.string().describe("The full new path, not just the folder.") }),
      needsApproval: asksFirst("move_path", ctx),
      execute: async ({ from, to }) => {
        if (usePlanStore.getState().active) return PLANNING;
        try {
          const a = await place(from);
          const b = await place(to);
          guard(a);
          guard(b);
          const kind = await kindOf(a);
          if (!kind) return { error: "there is nothing at that path", path: a };
          const before = await filesUnder(a, kind);
          const lost = await keep(before.files);
          await native.createDir(parentOf(b)).catch(() => {});
          const { imports } = await withImports([{ from: a, to: b }], () => invoke("fs_rename", { from: a, to: b, workspace: currentWorkspaceEnv() }), (path, text) => claim(path) && noteBefore(path, text));
          // A restore takes the files away from where they went.
          const under = slash(a);
          for (const f of before.files) {
            const there = kind === "file" ? b : `${slash(b)}${slash(f).slice(under.length)}`;
            if (claim(there)) noteBefore(there, null);
          }
          for (const k of [...ctx.readCache.keys()]) if (slash(k) === under || slash(k).startsWith(`${under}/`)) ctx.readCache.delete(k);
          for (const f of imports.files) ctx.readCache.delete(f);
          return { ok: true, from: a, to: b, ...(importsNote(imports) ? { imports: importsNote(imports) } : {}), ...(without(lost, before.all) ? { note: without(lost, before.all) } : {}) };
        } catch (e) {
          return fail(e);
        }
      },
    }),

    copy_path: tool({
      description: "Copy a file or folder to a new path. Refuses when something is already there.",
      inputSchema: z.object({ from: z.string(), to: z.string().describe("The full path of the copy.") }),
      needsApproval: asksFirst("copy_path", ctx),
      execute: async ({ from, to }) => {
        if (usePlanStore.getState().active) return PLANNING;
        try {
          const r = await checkReadableCanonical(resolvePath(from, ctx.getCwd()), native.canonicalize);
          if (!r.ok) return { error: r.reason };
          const b = await place(to);
          guard(b);
          const kind = await kindOf(r.canonical);
          if (!kind) return { error: "there is nothing at that path", path: r.canonical };
          if (await kindOf(b)) return { error: "something is already there", path: b };
          await native.createDir(parentOf(b)).catch(() => {});
          const workspace = currentWorkspaceEnv();
          const [made] = await invoke<string[]>("fs_copy", { sources: [r.canonical], destDir: parentOf(b), workspace });
          if (normalize(made) !== normalize(b)) await invoke("fs_rename", { from: made, to: b, workspace });
          for (const f of (await filesUnder(b, kind)).files) if (claim(f)) noteBefore(f, null);
          return { ok: true, from: r.canonical, to: b };
        } catch (e) {
          return fail(e);
        }
      },
    }),

    delete_path: tool({
      description: "Delete a file or folder (with everything in it). Always asks the user. Use this rather than a shell rm: text files can be brought back with the chat's restore.",
      inputSchema: z.object({ path: z.string() }),
      needsApproval: asksFirst("delete_path", ctx),
      execute: async ({ path }) => {
        if (usePlanStore.getState().active) return PLANNING;
        try {
          const p = await place(path);
          guard(p);
          const kind = await kindOf(p);
          if (!kind) return { error: "there is nothing at that path", path: p };
          const before = await filesUnder(p, kind);
          const lost = await keep(before.files);
          await invoke("fs_delete", { path: p, workspace: currentWorkspaceEnv() });
          for (const f of before.files) ctx.readCache.delete(f);
          return { ok: true, deleted: p, ...(kind === "dir" ? { files: before.all ? before.files.length : `more than ${MAX_KEPT}` } : {}), ...(without(lost, before.all) ? { note: without(lost, before.all) } : {}) };
        } catch (e) {
          return fail(e);
        }
      },
    }),
  } as const;
}
