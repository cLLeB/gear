// What a request to the model is made of, for the user to see where the room
// goes. Worked out only when they look.

import { asSchema, type ModelMessage, type ToolSet } from "ai";
import { create } from "zustand";

export interface ContextPart {
  name: string;
  tokens: number;
  /** Its largest pieces. */
  of?: { name: string; tokens: number }[];
}

interface Sent {
  modelId: string;
  limit: number;
  system: { name: string; text: string }[];
  tools: ToolSet;
  messages: readonly ModelMessage[];
}

/** The latest request of each chat. */
const sent = new Map<string, Sent>();
export function noteSent(sessionId: string | null, s: Sent): void {
  if (sessionId) sent.set(sessionId, s);
}

export const useContextDialog = create<{ sessionId: string | null }>(() => ({ sessionId: null }));
export const openContext = (sessionId: string) => useContextDialog.setState({ sessionId });

const tokens = (chars: number) => Math.ceil(chars / 4);
const size = (v: unknown) => (typeof v === "string" ? v.length : JSON.stringify(v ?? "").length);
/** Pictures and files are counted by the model in its own way; their data isn't text. */
const PICTURE = 1_500 * 4;

function top(of: Map<string, number>, most = 6): { name: string; tokens: number }[] {
  return [...of].sort((a, b) => b[1] - a[1]).slice(0, most).map(([name, chars]) => ({ name, tokens: tokens(chars) }));
}

export async function partsOf(s: Sent): Promise<ContextPart[]> {
  const out: ContextPart[] = s.system.filter((p) => p.text.trim()).map((p) => ({ name: p.name, tokens: tokens(p.text.length) }));
  const own = new Map<string, number>();
  const servers = new Map<string, number>();
  for (const [name, t] of Object.entries(s.tools)) {
    const schema = await Promise.resolve(asSchema(t.inputSchema as never).jsonSchema).catch(() => ({}));
    const chars = name.length + size(t.description) + size(schema);
    const server = /^mcp__(.+?)__/.exec(name)?.[1];
    if (server) servers.set(server, (servers.get(server) ?? 0) + chars);
    else own.set(name, chars);
  }
  const sum = (m: Map<string, number>) => tokens([...m.values()].reduce((a, b) => a + b, 0));
  out.push({ name: "Gear's tools", tokens: sum(own), of: top(own) });
  if (servers.size) out.push({ name: "MCP servers' tools", tokens: sum(servers), of: top(servers) });
  let yours = 0;
  let replies = 0;
  let thinking = 0;
  const results = new Map<string, number>();
  for (const m of s.messages) {
    if (typeof m.content === "string") {
      if (m.role === "user") yours += m.content.length;
      else replies += m.content.length;
      continue;
    }
    for (const p of m.content as { type: string; text?: string; toolName?: string; input?: unknown; output?: { type?: string; value?: unknown } }[]) {
      if (p.type === "file" || p.type === "image") yours += PICTURE;
      else if (p.type === "tool-result") {
        const value = p.output?.type === "content" && Array.isArray(p.output.value) ? p.output.value.reduce((n: number, v: { type?: string }) => n + (v?.type === "text" ? size(v) : PICTURE), 0) : size(p.output);
        const name = p.toolName ?? "tool";
        results.set(name, (results.get(name) ?? 0) + value);
      } else if (p.type === "tool-call") replies += size(p.input);
      else if (p.type === "reasoning") thinking += size(p.text);
      else if (m.role === "user") yours += size(p.text);
      else replies += size(p.text);
    }
  }
  out.push({ name: "Your messages and attachments", tokens: tokens(yours) }, { name: "Replies", tokens: tokens(replies) });
  if (thinking) out.push({ name: "Thinking", tokens: tokens(thinking) });
  if (results.size) out.push({ name: "What tools returned", tokens: sum(results), of: top(results) });
  return out.filter((p) => p.tokens > 0);
}

export async function contextOf(sessionId: string): Promise<{ modelId: string; limit: number; parts: ContextPart[] } | null> {
  const s = sent.get(sessionId);
  return s ? { modelId: s.modelId, limit: s.limit, parts: await partsOf(s) } : null;
}
