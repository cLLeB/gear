// Questions beside the chat: answered from what it holds, while it goes on
// working, and not added to it. /btw asks one, /recap asks where things stand.

import { create } from "zustand";
import { getOrCreateChat, useChatStore } from "../store/chatStore";
import { recentWork } from "./goal";
import { streamSmall } from "./oneShot";
import { smallModelFor } from "./smallModel";

export interface Aside {
  chat: string;
  title: string;
  answer: string;
  state: "answering" | "done" | "failed";
}
export const useAside = create<{ aside: Aside | null }>(() => ({ aside: null }));

let running: AbortController | null = null;
export function closeAside(): void {
  running?.abort();
  running = null;
  useAside.setState({ aside: null });
}

/**
 * Shows the answer to a question asked beside the chat `chat`, as `run`
 * writes it. Another question, or closing the card, aborts `signal`.
 */
export async function runAside(chat: string, title: string, run: (put: (answer: string) => void, signal: AbortSignal) => Promise<string>): Promise<void> {
  running?.abort();
  const mine = (running = new AbortController());
  const put = (p: Partial<Aside>) => running === mine && useAside.setState((x) => ({ aside: { chat, title, answer: "", state: "answering", ...x.aside, ...p } }));
  useAside.setState({ aside: { chat, title, answer: "", state: "answering" } });
  try {
    const answer = await run((answer) => put({ answer }), mine.signal);
    if (!mine.signal.aborted) put({ state: "done", answer: answer.trim() || "There was no answer." });
  } catch (e) {
    if (!mine.signal.aborted) put({ state: "failed", answer: e instanceof Error ? e.message : String(e) });
  }
}

async function ask(title: string, system: string, prompt: string, quick: boolean): Promise<void> {
  const s = useChatStore.getState();
  const chat = s.activeSessionId;
  if (!chat) return;
  const own = s.sessions.find((x) => x.id === chat)?.modelId ?? s.selectedModelId;
  const work = recentWork(getOrCreateChat(chat, true).messages, 80_000);
  await runAside(chat, title, async (put, signal) => {
    let answer = "";
    for await (const piece of streamSmall(quick ? smallModelFor(own).id : own, { system, prompt: `<chat>\n${work || "(nothing yet)"}\n</chat>\n\n${prompt}`, signal, maxOutputTokens: 4_000 })) put((answer += piece));
    return answer;
  });
}

export const askAside = (question: string) =>
  ask(
    question,
    "You are the coding assistant in the chat below, which may still be at work. The user asks something on the side. Answer it briefly and directly from what the chat shows and what you know. You have no tools here: if it needs a look at the files, say so. Don't continue the chat's task.",
    `The question: ${question}`,
    false,
  );

export const recap = () => ask("Where this stands", "You help a developer pick up a chat with a coding assistant after a break. Say in at most four short lines: what they wanted, what is done, what is still open or waiting for them. No headings, no preamble.", "Where does this stand?", true);
