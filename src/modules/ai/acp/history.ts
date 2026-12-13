// Conversations with Claude Code / Codex / Gemini CLI, kept on this machine so
// "New chat" doesn't throw the last one away. The agent's own session can't be
// resumed reliably, so past conversations open read-only.

import type { EngineId } from "./agents";
import type { FileChange } from "./changes";
import type { Item } from "./protocol";

export type SavedConversation = {
  id: string;
  agent: EngineId;
  title: string;
  cwd: string | null;
  startedAt: number;
  updatedAt: number;
  items: Item[];
  /** The agent's own session, to continue the conversation where the agent supports it. */
  sessionId?: string;
  /** Files the agent changed and their content from before, to review or undo later. */
  changes?: FileChange[];
};

/** Changes small enough to keep with the chat; big files are left out rather than filling storage. */
export function storableChanges(changes: FileChange[], maxChars = 300_000): FileChange[] {
  const out: FileChange[] = [];
  let used = 0;
  for (const c of changes) {
    const size = (c.original?.length ?? 0) + c.current.length;
    if (used + size > maxChars) continue;
    used += size;
    out.push(c);
  }
  return out;
}

const KEY = "gear.ai.agentHistory";
const MAX_CONVERSATIONS = 30;
/** Per conversation, so a few huge diffs can't fill the storage quota. */
const MAX_CHARS = 400_000;

/** The first thing the user asked, minus the open-file note, as a one-line title. */
export function titleFor(items: Item[]): string {
  const first = items.find((i) => i.kind === "user");
  if (!first || first.kind !== "user") return "New conversation";
  const text = first.text.replace(/^\(I have [^)]*\)\n(?:(```|~~~~)\n[\s\S]*?\n\1\n)?\n?/, "").trim();
  const line = text.split("\n")[0] ?? "";
  return line.length > 80 ? `${line.slice(0, 79)}…` : line || "New conversation";
}

/** Large tool output and diffs are trimmed first; the conversation stays readable. */
export function compact(items: Item[]): Item[] {
  let size = JSON.stringify(items).length;
  if (size <= MAX_CHARS) return items;
  const out = items.map((i) => (i.kind === "tool" ? { ...i, text: i.text.slice(0, 2000), diffs: i.diffs.slice(0, 3) } : i));
  size = JSON.stringify(out).length;
  return size <= MAX_CHARS ? out : out.slice(-200);
}

export function upsert(list: SavedConversation[], conv: SavedConversation): SavedConversation[] {
  const rest = list.filter((c) => c.id !== conv.id);
  return [{ ...conv, items: compact(conv.items) }, ...rest].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CONVERSATIONS);
}

export function loadHistory(): SavedConversation[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as SavedConversation[]) : [];
  } catch {
    return [];
  }
}

export function saveHistory(list: SavedConversation[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Quota: drop the oldest half and try once more; history is a convenience.
    try {
      localStorage.setItem(KEY, JSON.stringify(list.slice(0, Math.ceil(list.length / 2))));
    } catch {
      /* give up quietly */
    }
  }
}

/** "just now", "5 min ago", "yesterday", or a date. */
export function relativeTime(t: number, now = Date.now()): string {
  const s = Math.round((now - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return "yesterday";
  return new Date(t).toLocaleDateString();
}
