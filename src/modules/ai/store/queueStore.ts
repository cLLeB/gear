// Messages written while Gear's own agent is working. The run pauses after its
// current step, and the next message goes in with everything done so far still
// in context, so the user can steer without stopping the work.

import type { UIMessage } from "ai";
import { create } from "zustand";

export interface QueuedMessage {
  id: number;
  sessionId: string;
  parts: UIMessage["parts"];
}

let seq = 0;

export const useQueueStore = create<{ queued: QueuedMessage[] }>(() => ({ queued: [] }));

export function enqueue(sessionId: string, parts: UIMessage["parts"]): void {
  useQueueStore.setState((s) => ({ queued: [...s.queued, { id: ++seq, sessionId, parts }] }));
}

export function unqueue(id: number): void {
  useQueueStore.setState((s) => ({ queued: s.queued.filter((q) => q.id !== id) }));
}

/** This one goes next. */
export function moveFirst(id: number): void {
  useQueueStore.setState((s) => ({ queued: [...s.queued.filter((q) => q.id === id), ...s.queued.filter((q) => q.id !== id)] }));
}

export function hasQueued(sessionId: string | null): boolean {
  return useQueueStore.getState().queued.some((q) => q.sessionId === sessionId);
}

/** Takes the oldest waiting message of a chat out of the queue. */
export function takeQueued(sessionId: string): QueuedMessage | undefined {
  const next = useQueueStore.getState().queued.find((q) => q.sessionId === sessionId);
  if (next) unqueue(next.id);
  return next;
}

const NOTE = "<note>The user sent this while you were working. Take it into account now; if it doesn't change the task, carry on with the task afterwards.</note>";

/** Tells the model a message arrived mid-task (the chat itself shows only what was typed). */
export function markSteering(messages: UIMessage[]): UIMessage[] {
  return messages.map((m) => (m.role === "user" && (m.metadata as { steering?: boolean } | undefined)?.steering ? { ...m, parts: [{ type: "text" as const, text: NOTE }, ...m.parts] } : m));
}
