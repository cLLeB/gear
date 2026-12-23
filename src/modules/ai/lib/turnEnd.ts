// What may send the AI back to work when a turn ends: the user's Stop hooks,
// then the goal of the chat. Used for chats on screen and in the background.

import { getOrCreateChat } from "../store/chatStore";
import { originRoot, sendOnIn, sessionRoot } from "./sessionPlace";
import { nameChat, suggestNext } from "./chatExtras";
import { checkGoal } from "./goal";
import { runHooks } from "./hooks";

const MAX_HOOK_ROUNDS = 5;
const rounds = new Map<string, number>();
/** A message of the user's starts the count again. */
export const freshTurn = (id: string) => rounds.delete(id);

/** True when the AI was given more to do. */
export async function afterTurn(id: string): Promise<boolean> {
  void nameChat(id);
  const messages = getOrCreateChat(id, true).messages;
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  if (!(lastUser?.metadata as { again?: boolean } | undefined)?.again) freshTurn(id);
  const n = rounds.get(id) ?? 0;
  const text = [...messages].reverse().find((m) => m.role === "assistant")?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).pop() ?? "";
  const h = await runHooks("Stop", [], { stop_hook_active: n > 0, last_assistant_message: text }, { root: sessionRoot(id), sessionId: id });
  // A hook that is never satisfied must not run up the bill.
  if (h.block && !h.halt && n < MAX_HOOK_ROUNDS) {
    rounds.set(id, n + 1);
    await sendOnIn(id, `<note>A hook of the user's checked the work and asks for more:</note>\n\n${h.block}`);
    return true;
  }
  if (h.halt) return false;
  if (await checkGoal(id, originRoot(id))) return true;
  void suggestNext(id);
  return false;
}
