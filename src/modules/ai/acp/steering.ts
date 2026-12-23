// A message put into a running turn is read when the agent starts its next
// step, not in the middle of a reply it is writing. This tells when that is.

import type { SessionUpdate } from "./protocol";

export function stepTracker() {
  let reply: string | null = null;
  let toolEnded = false;
  return {
    /** A new turn begins. */
    reset() {
      reply = null;
      toolEnded = false;
    },
    /** A message was handed over: only what comes after it counts. */
    handedOver() {
      toolEnded = false;
    },
    /** True when this update is the first of a step that has read everything handed over. */
    begins(u: SessionUpdate): boolean {
      if (u.sessionUpdate === "agent_message_chunk" || u.sessionUpdate === "agent_thought_chunk") {
        const id = (u as { messageId?: string | null }).messageId;
        // Agents that don't say which reply a piece belongs to: show it at once.
        if (!id) return true;
        const next = reply !== null && id !== reply;
        reply = id;
        return next;
      }
      if (u.sessionUpdate === "tool_call_update" && ((u as { status?: string }).status === "completed" || (u as { status?: string }).status === "failed")) toolEnded = true;
      return u.sessionUpdate === "tool_call" && toolEnded;
    },
  };
}
