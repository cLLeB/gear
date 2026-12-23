import { tool } from "ai";
import { z } from "zod";
import { autoNotes, type MemoryScope, remember } from "../lib/memory";
import { usePermissions } from "../lib/permissions";
import type { ToolContext } from "./context";

export function buildMemoryTools(ctx: ToolContext) {
  return {
    remember: tool({
      description:
        "Save one short, lasting fact for future chats: a preference or correction the user states (\"always use pnpm\", \"answer in French\"), or a project fact that isn't obvious from the code. Use it when the user asks you to remember something, or clearly corrects how you should work from now on. Not for task progress, secrets, or anything the repository already says." +
        (autoNotes() ? " With scope \"notes\" you keep notes on this project for yourself, unasked and without interrupting: how to build or test it when that took some finding out, a trap you ran into, a decision and its reason. Add one when it would have saved you time, and correct one that proved wrong with replaces." : ""),
      inputSchema: z.object({
        note: z.string().min(3).max(300).describe("One self-contained sentence."),
        scope: z.enum(autoNotes() ? ["me", "project", "notes"] : ["me", "project"]).describe("me: applies in every project (~/.gear/AGENTS.md). project: this repository, shared with others through its AGENTS.md. notes: your own notes on this project, only on this computer."),
        replaces: z.string().optional().describe("Words from the earlier note this one corrects; that note is removed."),
      }),
      needsApproval: ({ scope }) => scope === "me" || scope !== "notes" && usePermissions.getState().mode === "ask",
      execute: async ({ note, scope, replaces }) => {
        try {
          const r = await remember(note, scope as MemoryScope, ctx.getWorkspaceRoot(), replaces);
          return { ok: true, path: r.path, ...(r.added ? {} : { note: "already remembered" }) };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      },
    }),
  } as const;
}
