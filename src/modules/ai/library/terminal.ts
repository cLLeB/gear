// Claude Code and Codex sessions started outside Gear (a terminal, another
// app), listed with the rest and continued here. The first message in Gear
// loads the session itself, so the agent knows everything that was said.

import { invoke } from "@tauri-apps/api/core";
import type { SavedConversation } from "../acp/history";
import type { Turn } from "./chats";

export interface TerminalSession {
  agent: "claude" | "codex";
  id: string;
  title: string;
  cwd: string;
  modified: number;
  /** Started in the Claude desktop app, not a terminal. */
  desktop?: boolean;
}

export const OUTSIDE = { claude: "Claude Code", codex: "Codex" } as const;

/** Where a session was started, as the chat list says it. */
export const startedIn = (s: Pick<TerminalSession, "agent" | "desktop">) => (s.desktop ? "Claude desktop app" : `${OUTSIDE[s.agent]}, outside Gear`);
const listOf = (agent: TerminalSession["agent"]) =>
  invoke<Omit<TerminalSession, "agent">[]>(`${agent}_sessions_list`, { limit: 200 }).then(
    (l) => l.map((s): TerminalSession => ({ ...s, agent })),
    (): TerminalSession[] => [],
  );
export const listTerminalSessions = async () => (await Promise.all([listOf("claude"), listOf("codex")])).flat();
export const readTerminalSession = (s: Pick<TerminalSession, "id" | "agent">) => invoke<{ turns: Turn[]; cut: boolean }>(`${s.agent}_session_read`, { id: s.id });

/** Those Gear doesn't have as a chat of its own already. */
export function notInGear(sessions: readonly TerminalSession[], history: readonly SavedConversation[]): TerminalSession[] {
  const ours = new Set(history.map((h) => h.sessionId));
  return sessions.filter((s) => !ours.has(s.id));
}

/** The session as one of Gear's saved chats. */
export function asSaved(s: TerminalSession, turns: readonly Turn[], cut: boolean): SavedConversation {
  return {
    id: `${s.agent === "claude" ? "cc" : "cx"}-${s.id}`,
    agent: s.agent,
    title: s.title,
    renamed: true,
    cwd: s.cwd,
    startedAt: s.modified,
    updatedAt: s.modified,
    sessionId: s.id,
    items: [
      { kind: "notice", tone: "info", text: `${s.desktop ? "Started in the Claude desktop app." : "Started outside Gear."}${cut ? ` The earlier part isn't shown, but ${OUTSIDE[s.agent]} still has it.` : ""}` },
      ...turns.map((t) => (t.who === "you" ? ({ kind: "user", text: t.text } as const) : ({ kind: "agent", text: t.text } as const))),
    ],
  };
}
