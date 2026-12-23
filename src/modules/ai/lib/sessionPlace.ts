// Where a chat works, and handing it more to do.

import { useChatStore } from "../store/chatStore";
import { originOf } from "./isolated";

/** The folder a chat works in: its own, or the one that is open. */
export const sessionRoot = (id: string | null): string | null => {
  const s = useChatStore.getState();
  return s.sessions.find((x) => x.id === id)?.root ?? s.live.getWorkspaceRoot();
};
export const sessionCwd = (id: string | null): string | null => {
  const s = useChatStore.getState();
  return s.sessions.find((x) => x.id === id)?.root ?? s.live.getCwd();
};
/** The project the user's rules are kept for. */
export const originRoot = (id: string | null): string | null => originOf(sessionRoot(id));

/** More to do, on Gear's own account, once a turn is over. */
export async function sendOnIn(id: string, text: string): Promise<void> {
  const { sendTo, textParts } = await import("./startRun");
  // It is over as far as this goes; "waiting" for the user to look isn't work.
  const { setRun } = await import("../store/runsStore");
  setRun(id, { state: "idle" });
  void sendTo(id, textParts(text), { again: true });
}
