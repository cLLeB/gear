// Claude Code sessions started outside Gear (a terminal, another app), listed
// with the rest and continued here. The first message in Gear loads the
// session itself, so Claude Code knows everything that was said.

import { invoke } from "@tauri-apps/api/core";
import type { SavedConversation } from "../acp/history";
import type { Turn } from "./chats";

export interface TerminalSession {
  id: string;
  title: string;
  cwd: string;
  modified: number;
}

export const listTerminalSessions = () => invoke<TerminalSession[]>("claude_sessions_list", { limit: 200 }).catch((): TerminalSession[] => []);
export const readTerminalSession = (id: string) => invoke<{ turns: Turn[]; cut: boolean }>("claude_session_read", { id });

/** Those Gear doesn't have as a chat of its own already. */
export function notInGear(sessions: readonly TerminalSession[], history: readonly SavedConversation[]): TerminalSession[] {
  const ours = new Set(history.map((h) => h.sessionId));
  return sessions.filter((s) => !ours.has(s.id));
}

/** The session as one of Gear's saved chats. */
export function asSaved(s: TerminalSession, turns: readonly Turn[], cut: boolean): SavedConversation {
  return {
    id: `cc-${s.id}`,
    agent: "claude",
    title: s.title,
    renamed: true,
    cwd: s.cwd,
    startedAt: s.modified,
    updatedAt: s.modified,
    sessionId: s.id,
    items: [
      { kind: "notice", tone: "info", text: cut ? "Started outside Gear. The earlier part isn't shown, but Claude Code still has it." : "Started outside Gear." },
      ...turns.map((t) => (t.who === "you" ? ({ kind: "user", text: t.text } as const) : ({ kind: "agent", text: t.text } as const))),
    ],
  };
}
