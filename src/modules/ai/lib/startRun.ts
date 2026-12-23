// Starts chats that work on their own, in the background or in front, and
// hands messages to a chat whether or not it is the one on screen.

import type { UIMessage } from "@ai-sdk/react";
import { toast } from "sonner";
import type { ModelId } from "../config";
import { enqueue } from "../store/queueStore";
import { getOrCreateChat, hasKeyForModel, useChatStore } from "../store/chatStore";
import { isBusyRun, setRun } from "../store/runsStore";
import { startTurn } from "./checkpoints";
import type { SessionMeta } from "./sessions";
import { overLimit, usd } from "./usage";
import { makeCopy } from "./worktreeAgent";

type Parts = UIMessage["parts"];
export const textParts = (text: string): Parts => [{ type: "text", text }];

/** Null when Gear's agent can start; otherwise why not. */
export function cantRun(modelId: ModelId = useChatStore.getState().selectedModelId): string | null {
  if (!hasKeyForModel(modelId)) return "Connect an AI provider in Settings → Models first";
  const over = overLimit();
  return over ? `Monthly limit reached: ${usd(over.spent)} of ${usd(over.limit)}` : null;
}

/** Changes in a copy are looked at when they are brought over; they have no part in going back to a message. */
export const turnFor = (id: string): number | undefined => (useChatStore.getState().sessions.find((s) => s.id === id)?.copy ? undefined : startTurn());

export async function sendTo(id: string, parts: Parts, more: Record<string, unknown> = {}): Promise<void> {
  if (isBusyRun(id)) return enqueue(id, parts);
  await useChatStore.getState().ensureLoaded(id);
  const chat = getOrCreateChat(id);
  setRun(id, { state: "working" });
  await chat.sendMessage({ role: "user", parts, metadata: { checkpoint: turnFor(id), ...more } } as Parameters<typeof chat.sendMessage>[0]);
}

export interface RunOptions {
  parts: Parts;
  title: string;
  /** Works in a copy of the project instead of the project itself. */
  copy?: boolean;
  modelId?: ModelId;
  /** Folder it works in; the open one by default. */
  root?: string;
  /** Show it right away. */
  open?: boolean;
  group?: string;
}

/** The new chat's id, or null when it couldn't start. */
export async function startRun(o: RunOptions): Promise<string | null> {
  const no = cantRun(o.modelId);
  if (no) {
    toast.error("Can't start an agent", { description: no });
    return null;
  }
  const store = useChatStore.getState();
  const root = o.root ?? store.live.getWorkspaceRoot();
  let place: Pick<SessionMeta, "root" | "copy"> = o.root ? { root: o.root } : {};
  if (o.copy) {
    if (!root) {
      toast.error("Open a folder first");
      return null;
    }
    const made = await makeCopy(root, o.title);
    if (!made) return null;
    place = made;
  }
  const id = store.addSession({ title: o.title, modelId: o.modelId, group: o.group, ...place });
  if (o.open) useChatStore.getState().switchSession(id);
  void sendTo(id, o.parts);
  return id;
}

/** A short name for a chat, from what it was asked. */
export const titleFrom = (text: string): string => {
  const line = text.replace(/<[^>]+>/g, " ").trim().split("\n")[0].replace(/\s+/g, " ").trim();
  return line.length > 48 ? `${line.slice(0, 47).trimEnd()}…` : line || "Agent";
};
