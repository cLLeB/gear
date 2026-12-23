// The same task given to several models at once, each in its own copy of the
// project, to take the best answer.

import type { UIMessage } from "@ai-sdk/react";
import { create } from "zustand";
import { toast } from "sonner";
import { getModel, type ModelId } from "../config";
import { getOrCreateChat, useChatStore } from "../store/chatStore";
import { confirmPick } from "@/modules/quick-pick";
import { bringOver, copyOf, removeCopy } from "./worktreeAgent";
import { startRun, titleFrom } from "./startRun";

type Parts = UIMessage["parts"];
export const useCompareRuns = create<{ ask: { parts: Parts; task: string } | null; group: string | null }>(() => ({ ask: null, group: null }));
export const closeCompare = () => useCompareRuns.setState({ ask: null, group: null });

export const inGroup = (group: string) => useChatStore.getState().sessions.filter((s) => s.group === group);
/** The latest comparison that still has more than one chat. */
export function lastGroup(): string | null {
  const count = new Map<string, number>();
  for (const s of useChatStore.getState().sessions) if (s.group) count.set(s.group, (count.get(s.group) ?? 0) + 1);
  return [...count].filter(([, n]) => n > 1).map(([g]) => g).sort().pop() ?? null;
}

export const MAX_MODELS = 4;
export async function startCompare(o: { parts: Parts; task: string; models: readonly ModelId[]; copies: boolean }): Promise<void> {
  // Sorts by time, so the newest is last.
  const group = `c${Date.now()}`;
  let started = 0;
  for (const modelId of o.models) {
    const id = await startRun({ parts: o.copies ? o.parts : [...o.parts, { type: "text", text: "<note>Several models answer this side by side in the same folder. Read and explain only: change no files and run no command that changes anything.</note>" }], title: `${getModel(modelId).label}: ${titleFrom(o.task)}`, modelId, copy: o.copies, group });
    // Without a copy for the first there won't be one for the others.
    if (!id) break;
    started++;
  }
  useCompareRuns.setState({ ask: null, group: started ? group : null });
}

/** The last thing it said, and how much it did to get there. */
export function outcome(messages: readonly UIMessage[]): { text: string; tools: number } {
  let text = "";
  let tools = 0;
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const p of m.parts) {
      if (p.type === "text" && p.text.trim()) text = p.text;
      else if (p.type.startsWith("tool-") || p.type === "dynamic-tool") tools++;
    }
  }
  return { text, tools };
}

/** Takes one: its changes come into the project, and the others can go. */
export async function takeRun(id: string): Promise<void> {
  const me = useChatStore.getState().sessions.find((s) => s.id === id);
  if (!me?.group) return;
  const others = inGroup(me.group).filter((s) => s.id !== id);
  if (copyOf(id) && !(await bringOver(id))) return;
  closeCompare();
  useChatStore.getState().switchSession(id);
  useChatStore.getState().openMini();
  if (!others.length || !(await confirmPick(`Delete the other ${others.length === 1 ? "answer" : `${others.length} answers`}?`, "Delete", others.map((s) => s.title.split(":")[0]).join(", ") + (others.some((s) => s.copy) ? ". Their chats and copies of the project go, with the changes in them." : ". Their chats go.")))) return;
  for (const s of others) if (await removeCopy(s.id, true)) useChatStore.getState().deleteSession(s.id, true);
  toast.success("Kept the one you picked");
}

export const chatOf = (id: string) => getOrCreateChat(id, true);
