// Conversations with Claude Code / Codex / Gemini CLI, kept in a file in
// Gear's app data until the user deletes them (no cap). Reopening one and
// sending a message resumes the agent's own session where it supports that.

import { LazyStore } from "@tauri-apps/plugin-store";
import type { EngineId } from "./agents";
import type { FileChange } from "./changes";
import type { ProjectCopy } from "../lib/worktreeAgent";
import type { Item } from "./protocol";

/** A chat's own copy of the project (a git worktree), and the folder in it the agent works in. */
export type AgentCopy = ProjectCopy & { root: string };

export type SavedConversation = {
  id: string;
  agent: EngineId;
  title: string;
  cwd: string | null;
  startedAt: number;
  updatedAt: number;
  items: Item[];
  pinned?: boolean;
  /** The user named it: the title no longer follows the first message. */
  renamed?: boolean;
  /** The agent's own session, to continue the conversation where the agent supports it. */
  sessionId?: string;
  /** Files the agent changed and their content from before, to review or undo later. */
  changes?: FileChange[];
  /** It works in its own copy of the project instead of the project itself. */
  copy?: AgentCopy;
  /** Carried on in a terminal: the agent's session holds turns that aren't here yet. */
  inTerminal?: boolean;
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

/** Where these lived before (localStorage, capped): migrated once, then removed. */
const LEGACY_KEY = "gear.ai.agentHistory";
const STORE_PATH = "gear-agent-history.json";
const KEY_CONVERSATIONS = "conversations";
/** Per conversation, before tool output is trimmed (messages are never dropped). */
const MAX_CHARS = 2_000_000;

const store = new LazyStore(STORE_PATH, { defaults: {}, autoSave: 200 });
let loaded = false;

/** The first thing the user asked, minus the open-file note, as a one-line title. */
export function titleFor(items: Item[]): string {
  const first = items.find((i) => i.kind === "user");
  if (!first || first.kind !== "user") return "New conversation";
  const text = first.text.replace(/<note>[\s\S]*?<\/note>\n*/g, "").replace(/^\(I have [^)]*\)\n(?:(```|~~~~)\n[\s\S]*?\n\1\n)?\n?/, "").trim();
  const line = text.split("\n")[0] ?? "";
  return line.length > 80 ? `${line.slice(0, 79)}…` : line || "New conversation";
}

/** Huge tool output and diffs are trimmed; every message is kept. */
export function compact(all: Item[], maxChars = MAX_CHARS): Item[] {
  // Pictures are shown live only: a few screenshots would fill the whole budget.
  const items = all.map((i) => (i.kind === "tool" && i.images ? { ...i, images: undefined } : i));
  if (JSON.stringify(items).length <= maxChars) return items;
  const out = items.map((i) => (i.kind === "tool" ? { ...i, text: i.text.slice(0, 2000), diffs: i.diffs.slice(0, 3) } : i));
  if (JSON.stringify(out).length <= maxChars) return out;
  return out.map((i) => (i.kind === "tool" ? { ...i, text: i.text.slice(0, 200), diffs: [] } : i));
}

export function upsert(list: SavedConversation[], conv: SavedConversation): SavedConversation[] {
  const rest = list.filter((c) => c.id !== conv.id);
  const prev = list.find((c) => c.id === conv.id);
  const kept = prev && { pinned: prev.pinned, renamed: prev.renamed, title: prev.renamed ? prev.title : conv.title };
  return [{ ...conv, ...kept, items: compact(conv.items) }, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
}

function readLegacy(): SavedConversation[] {
  try {
    const raw = globalThis.localStorage?.getItem(LEGACY_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as SavedConversation[]) : [];
  } catch {
    return [];
  }
}

/** Every saved conversation, newest first. The first load moves the old capped list over. */
export async function loadHistory(): Promise<SavedConversation[]> {
  let list = await store.get<SavedConversation[]>(KEY_CONVERSATIONS).catch(() => undefined);
  if (!Array.isArray(list)) {
    list = readLegacy();
    if (list.length) {
      await store.set(KEY_CONVERSATIONS, list);
      await store.save();
    }
  }
  try {
    globalThis.localStorage?.removeItem(LEGACY_KEY);
  } catch {
    /* nothing to clean up */
  }
  loaded = true;
  return list;
}

/** Old and new lists together, by id (the newer copy of a conversation wins). */
export function mergeHistory(a: SavedConversation[], b: SavedConversation[]): SavedConversation[] {
  const byId = new Map<string, SavedConversation>();
  for (const c of [...a, ...b]) {
    const prev = byId.get(c.id);
    if (!prev || c.updatedAt >= prev.updatedAt) byId.set(c.id, c);
  }
  return [...byId.values()].sort((x, y) => y.updatedAt - x.updatedAt);
}

/** Saves the list. Ignored until it has been loaded, so an early save can't overwrite the file. */
export function saveHistory(list: SavedConversation[]): void {
  if (!loaded) return;
  void store.set(KEY_CONVERSATIONS, list).catch(() => {});
}

/** Writes pending changes to disk now, for quitting. */
export async function flushHistory(): Promise<void> {
  if (loaded) await store.save().catch(() => {});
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
