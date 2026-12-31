// Every chat in one list - Gear AI's and those with Claude Code, Codex and
// Gemini - with full-text search over what was said.

import type { UIMessage } from "ai";
import { splitAttachments, splitContextNote } from "../acp/messageParts";
import type { SavedConversation } from "../acp/history";
import type { Item } from "../acp/protocol";
import type { SessionMeta } from "../lib/sessions";
import { OUTSIDE, startedIn, type TerminalSession } from "./terminal";

export interface ChatEntry {
  /** Unique across both kinds. */
  key: string;
  id: string;
  /** "terminal": a Claude Code or Codex session Gear has only seen on disk. */
  kind: "gear" | "agent" | "terminal";
  title: string;
  /** Who answered, or for a session from outside Gear, where it was started. */
  engine: string;
  /** Who answered, when `engine` says where the chat was started instead. */
  speaker?: string;
  updatedAt: number;
  pinned: boolean;
  folder?: string;
}

const folderName = (p: string | null) => p?.replace(/\\/g, "/").split("/").filter(Boolean).pop();

export function listChats(sessions: readonly SessionMeta[], history: readonly SavedConversation[], label: (e: SavedConversation["agent"]) => string, terminal: readonly TerminalSession[] = []): ChatEntry[] {
  return [
    // Empty chats aren't worth finding.
    ...sessions.filter((s) => s.title && s.title !== "New chat").map((s): ChatEntry => ({ key: `g:${s.id}`, id: s.id, kind: "gear", title: s.title, engine: "Gear AI", updatedAt: s.updatedAt, pinned: s.pinned === true })),
    ...history.map((h): ChatEntry => ({ key: `a:${h.id}`, id: h.id, kind: "agent", title: h.title, engine: label(h.agent), updatedAt: h.updatedAt, pinned: h.pinned === true, folder: folderName(h.cwd) })),
    ...terminal.map((t): ChatEntry => ({ key: `t:${t.id}`, id: t.id, kind: "terminal", title: t.title, engine: startedIn(t), speaker: OUTSIDE[t.agent], updatedAt: t.modified, pinned: false, folder: folderName(t.cwd) })),
  ].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
}

const clean = (t: string) =>
  splitContextNote(splitAttachments(t.replace(/<Gear-command[^>]*>\n*/g, "").replace(/<snippet\b[^>]*>[\s\S]*?<\/snippet>\n*/g, "")).rest).rest.trim();

export interface Turn {
  who: "you" | "ai";
  text: string;
}

export function turnsOfMessages(messages: readonly UIMessage[]): Turn[] {
  return messages.flatMap((m) => {
    if (m.role === "system") return [];
    const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).filter(Boolean).join("\n\n");
    const said = m.role === "user" ? clean(text) : text.trim();
    return said ? [{ who: m.role === "user" ? ("you" as const) : ("ai" as const), text: said }] : [];
  });
}

export function turnsOfItems(items: readonly Item[]): Turn[] {
  const out: Turn[] = [];
  for (const i of items) {
    if (i.kind !== "user" && i.kind !== "agent") continue;
    const who = i.kind === "user" ? "you" : "ai";
    const text = i.kind === "user" ? clean(i.text) : i.text.trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last?.who === who && who === "ai") last.text += `\n\n${text}`;
    else out.push({ who, text });
  }
  return out;
}

export interface Hit {
  chat: ChatEntry;
  /** Text around the first match in the conversation, when it isn't just the title. */
  snippet?: string;
}

/** Every word has to appear somewhere in the chat; title matches come first. */
export function searchChats(query: string, chats: readonly ChatEntry[], textOf: (key: string) => string | undefined): Hit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return chats.map((chat) => ({ chat }));
  const scored: { hit: Hit; score: number }[] = [];
  for (const chat of chats) {
    const title = `${chat.title} ${chat.engine} ${chat.folder ?? ""}`.toLowerCase();
    const text = textOf(chat.key) ?? "";
    const low = text.toLowerCase();
    if (!words.every((w) => title.includes(w) || low.includes(w))) continue;
    const inTitle = words.filter((w) => title.includes(w)).length;
    const phrase = low.indexOf(query.trim().toLowerCase());
    const at = phrase >= 0 ? phrase : Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0), Infinity);
    const snippet = Number.isFinite(at) ? around(text, at) : undefined;
    scored.push({ hit: { chat, snippet: inTitle === words.length ? undefined : snippet }, score: inTitle * 10 + (phrase >= 0 ? 5 : 0) });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.hit);
}

function around(text: string, at: number): string {
  const from = Math.max(0, at - 40);
  return `${from ? "…" : ""}${text.slice(from, at + 120).replace(/\s+/g, " ").trim()}…`;
}

export function toMarkdown(title: string, turns: readonly Turn[], engine: string): string {
  return [`# ${title}`, ...turns.map((t) => `## ${t.who === "you" ? "You" : engine}\n\n${t.text}`)].join("\n\n") + "\n";
}
