// Small things done once a reply is complete: a proper title for the chat, and
// a guess at what the user will say next, offered in the empty message box.

import type { UIMessage } from "@ai-sdk/react";
import { create } from "zustand";
import type { ModelId } from "../config";
import { getOrCreateChat, useChatStore } from "../store/chatStore";
import { turnsOfMessages } from "../library/chats";
import { askSmall } from "./oneShot";
import { deriveTitle } from "./sessions";
import { isLocalModel } from "./smallModel";
import { overLimit } from "./usage";

const modelOf = (id: string): ModelId => {
  const s = useChatStore.getState();
  return s.sessions.find((x) => x.id === id)?.modelId ?? s.selectedModelId;
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n / 2)}\n…\n${s.slice(-n / 2)}` : s);
const talk = (messages: readonly UIMessage[], last: number, each: number) =>
  turnsOfMessages(messages as UIMessage[])
    .slice(-last)
    .map((t) => `${t.who === "you" ? "USER" : "ASSISTANT"}: ${clip(t.text, each)}`)
    .join("\n\n");

/** One line, without the quotes and full stop models like to add. */
export function cleanTitle(text: string): string {
  const line = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim().split("\n")[0].replace(/^(title|chat title)\s*:\s*/i, "").replace(/^[\s"'“”*#-]+|[\s"'“”*.]+$/g, "");
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

const naming = new Set<string>();
export async function nameChat(id: string): Promise<void> {
  const meta = useChatStore.getState().sessions.find((s) => s.id === id);
  // Agents with their own copy and chats being compared are known by the names they have.
  if (!meta || meta.copy || meta.group || naming.has(id) || overLimit()) return;
  const messages = getOrCreateChat(id, true).messages;
  const first = deriveTitle(messages);
  if (meta.title !== first || messages.filter((m) => m.role === "user").length > 3) return;
  naming.add(id);
  try {
    const said = await askSmall(modelOf(id), {
      system: "You name chats between a developer and a coding assistant. Answer with a title of 2 to 6 words that says what the chat is about, in the user's language, in sentence case, without quotes. If there is nothing to name yet (a greeting), answer with a single dash.",
      prompt: talk(messages, 4, 1_500),
    });
    const title = cleanTitle(said);
    // Renamed by the user meanwhile: theirs stays.
    if (title && useChatStore.getState().sessions.find((s) => s.id === id)?.title === first) useChatStore.getState().renameSession(id, title);
  } catch {
    /* the first words stay the title */
  } finally {
    naming.delete(id);
  }
}

const KEY = "gear.ai.suggestReplies";
const wanted = () => {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
};
export const useSuggestion = create<{ on: boolean; chat: string | null; text: string }>(() => ({ on: wanted(), chat: null, text: "" }));
export function setSuggestions(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* this session only */
  }
  useSuggestion.setState({ on, text: "" });
}
export const dropSuggestion = () => useSuggestion.getState().text && useSuggestion.setState({ text: "" });

export function cleanSuggestion(text: string): string {
  const line = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim().split("\n")[0].replace(/^(user)\s*:\s*/i, "").replace(/^["'“”]+|["'“”]+$/g, "").trim();
  return /^(-|none|n\/a|\(.*\))$/i.test(line) || line.length > 140 ? "" : line;
}

/** Offers the likely next message, when there is one. Not with local models, which would keep the user waiting for it. */
export async function suggestNext(id: string): Promise<void> {
  const model = modelOf(id);
  const s = useChatStore.getState();
  if (!useSuggestion.getState().on || s.activeSessionId !== id || isLocalModel(model) || overLimit()) return;
  const messages = getOrCreateChat(id, true).messages;
  if (messages[messages.length - 1]?.role !== "assistant") return;
  const size = messages.length;
  try {
    const said = await askSmall(model, {
      system: "You predict what a developer will type next to their coding assistant. Answer with that one message only: at most 12 words, in their language and style, something concrete that follows from the last reply (the next step, an answer to its question, a check). If nothing is clearly next, answer with a single dash. Never thank, praise or say goodbye.",
      prompt: talk(messages, 6, 2_000),
    });
    // The chat went on, or another one is in front.
    if (useChatStore.getState().activeSessionId === id && getOrCreateChat(id, true).messages.length === size) useSuggestion.setState({ chat: id, text: cleanSuggestion(said) });
  } catch {
    /* nothing is offered */
  }
}
