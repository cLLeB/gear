// Draws a picture with one of the user's providers and saves it in the project.

import { invoke } from "@tauri-apps/api/core";
import { tool } from "ai";
import { z } from "zod";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { drawPicture, extensionOf, imageModel } from "../lib/imageModels";
import { native } from "../lib/native";
import { checkWritableCanonical } from "../lib/security";
import { keepPicture } from "../lib/toolPictures";
import { asksFirst, resolvePath, type ToolContext } from "./context";

/** The path with the ending that fits what came back. */
export const withEnding = (path: string, ext: string): string => {
  const now = /\.(png|jpe?g|webp)$/i.exec(path);
  if (!now) return `${path}.${ext}`;
  return now[1].toLowerCase().replace("jpeg", "jpg") === ext ? path : `${path.slice(0, now.index)}.${ext}`;
};

export function buildImageTools(ctx: ToolContext) {
  return {
    generate_image: tool({
      description:
        "Draw a picture from a description and save it as a file: an illustration, an icon, a placeholder photo, a texture. Costs the user money each time, so only when a picture is wanted. For diagrams, charts, logos made of simple shapes and anything with exact text, write SVG or Mermaid instead.",
      inputSchema: z.object({
        prompt: z.string().min(1).describe("What it shows, in detail: subject, style, colors, background, framing."),
        path: z.string().min(1).describe("Where to save it, e.g. public/hero.png. The ending is changed when the picture comes in another format."),
        shape: z.enum(["square", "landscape", "portrait"]).optional().describe("Default: square."),
      }),
      needsApproval: asksFirst("generate_image", ctx),
      execute: async ({ prompt, path, shape }, { abortSignal }) => {
        if (ctx.planning()) return { error: "Plan mode is on: put the picture in the plan instead." };
        try {
          const model = await imageModel();
          if (!model) return { error: "No provider that draws pictures is connected. OpenAI, Google and xAI can: the user adds a key in Settings → Models." };
          const allowed = async (p: string) => {
            const s = await checkWritableCanonical(resolvePath(p, ctx.getCwd()), native.canonicalize);
            if (!s.ok) throw new Error(s.reason);
            return s.canonical;
          };
          await allowed(path);
          const pic = await drawPicture(model, prompt, shape ?? "square", abortSignal);
          const target = await allowed(withEnding(path, extensionOf(pic.mediaType)));
          const dir = target.replace(/\\/g, "/").split("/").slice(0, -1).join("/");
          await native.createDir(dir).catch(() => {});
          const taken = (await native.readDirAll(dir).catch(() => [])).some((e) => e.name.toLowerCase() === target.replace(/\\/g, "/").split("/").pop()?.toLowerCase());
          if (taken) return { error: `${target} exists already. Pick another name, or delete it first if the user wants it replaced.`, shot: keepPicture(pic.data, pic.mediaType) };
          await invoke("fs_write_bytes", { path: target, data: pic.data, workspace: currentWorkspaceEnv() });
          return { ok: true, path: target, model: model.model, shot: keepPicture(pic.data, pic.mediaType) };
        } catch (e) {
          if (abortSignal?.aborted) throw e;
          return { error: e instanceof Error ? e.message : String(e) };
        }
      },
      toModelOutput: ({ output }) => {
        const { shot: _shot, ...rest } = output as Record<string, unknown>;
        return { type: "json", value: (_shot ? { ...rest, note: "The user sees the picture in the chat." } : rest) as never };
      },
    }),
  } as const;
}
