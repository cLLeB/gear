import { tool } from "ai";
import { z } from "zod";
import { remember } from "../lib/memory";
import { usePermissions } from "../lib/permissions";
import type { ToolContext } from "./context";

export function buildMemoryTools(ctx: ToolContext) {
  return {
    remember: tool({
      description:
        "Save one short, lasting fact for future chats: a preference or correction the user states (\"always use pnpm\", \"answer in French\"), or a project fact that isn't obvious from the code. Use it when the user asks you to remember something, or clearly corrects how you should work from now on. Not for task progress, secrets, or anything the repository already says.",
      inputSchema: z.object({
        note: z.string().min(3).max(300).describe("One self-contained sentence."),
        scope: z.enum(["me", "project"]).describe("me: applies in every project (~/.gear/AGENTS.md). project: this repository, shared with others through its AGENTS.md."),
      }),
      needsApproval: ({ scope }) => scope === "me" || usePermissions.getState().mode === "ask",
      execute: async ({ note, scope }) => {
        try {
          const r = await remember(note, scope, ctx.getWorkspaceRoot());
          return { ok: true, path: r.path, ...(r.added ? {} : { note: "already remembered" }) };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      },
    }),
  } as const;
}
