// /compact: go on in a new chat that starts from a summary of this one. The
// long chat stays in the library, so nothing is lost.

import type { UIMessage } from "ai";
import { turnsOfMessages } from "../library/chats";
import { getOrCreateChat, useChatStore } from "../store/chatStore";
import { SUMMARY_MARKER, SUMMARY_SYSTEM } from "./summarize";

const MAX_CHARS = 240_000;

export function compactMessages(summary: string, focus: string, now = Date.now()): UIMessage[] {
  return [
    { id: `compact-${now}-u`, role: "user", parts: [{ type: "text", text: `${SUMMARY_MARKER}${focus ? `\n(Focus: ${focus})` : ""}` }] },
    { id: `compact-${now}-a`, role: "assistant", parts: [{ type: "text", text: summary }] },
  ];
}

/** Returns why it couldn't, or null when the new chat is open. */
export async function compactChat(focus = ""): Promise<string | null> {
  const id = useChatStore.getState().activeSessionId;
  const messages = id ? getOrCreateChat(id).messages : [];
  if (messages.length < 4) return "This chat is still short";
  const files = new Set<string>();
  for (const m of messages)
    for (const p of m.parts) {
      const part = p as { type: string; state?: string; input?: { path?: unknown } };
      if (/^tool-(edit|multi_edit|write_file)$/.test(part.type) && part.state === "output-available" && typeof part.input?.path === "string") files.add(part.input.path);
    }
  const text = turnsOfMessages(messages).map((t) => `${t.who === "you" ? "USER" : "ASSISTANT"}: ${t.text}`).join("\n\n");
  const { generateOneShot } = await import("./oneShot");
  const summary = await generateOneShot({
    system: SUMMARY_SYSTEM + (focus ? `\nThe user asked to keep in particular: ${focus}` : ""),
    prompt: `${text.slice(-MAX_CHARS)}${files.size ? `\n\nFILES CHANGED: ${[...files].join(", ")}` : ""}`,
    maxOutputTokens: 4_000,
  });
  if (!summary.trim()) return "The model returned no summary";
  // The user may have moved to another chat meanwhile: don't pull them away.
  if (useChatStore.getState().activeSessionId !== id) return "You switched chats, so nothing was compacted";
  useChatStore.getState().forkSession(compactMessages(summary.trim(), focus), "continued");
  return null;
}
