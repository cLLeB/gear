// Summarizing compaction: when a conversation nears the context window even
// after old tool output was elided, the older part is replaced by a summary
// the model writes itself, and the recent turns stay word for word. Runs
// before a turn and between steps of a long agent run.

import { generateText, type LanguageModel, type ModelMessage } from "ai";

const KEEP_RECENT = 16;
const TRIGGER = 0.8;
const PART_CAP = 2_000;
const TRANSCRIPT_CAP = 240_000;

export const SUMMARY_MARKER = "[Summary of the earlier part of this conversation]";

export function approxTokens(messages: readonly ModelMessage[]): number {
  return JSON.stringify(messages).length / 4;
}

const clip = (s: string, n = PART_CAP) => (s.length > n ? `${s.slice(0, n)} …[${s.length - n} more chars]` : s);

/** A plain-text transcript of messages, tool output clipped, for the summarizer to read. */
export function transcript(messages: readonly ModelMessage[]): string {
  const lines: string[] = [];
  for (const m of messages) {
    if (typeof m.content === "string") {
      lines.push(`${m.role.toUpperCase()}: ${clip(m.content, 8_000)}`);
      continue;
    }
    for (const p of m.content as { type: string; text?: string; toolName?: string; input?: unknown; output?: unknown }[]) {
      if (p.type === "text" && p.text) lines.push(`${m.role.toUpperCase()}: ${clip(p.text, 8_000)}`);
      else if (p.type === "tool-call") lines.push(`TOOL CALL ${p.toolName}: ${clip(JSON.stringify(p.input ?? {}), 600)}`);
      else if (p.type === "tool-result") lines.push(`TOOL RESULT ${p.toolName ?? ""}: ${clip(JSON.stringify(p.output ?? ""))}`);
      else if (p.type === "reasoning" && p.text) lines.push(`THINKING: ${clip(p.text, 1_000)}`);
    }
  }
  const all = lines.join("\n");
  return all.length > TRANSCRIPT_CAP ? `…[earliest part omitted]\n${all.slice(-TRANSCRIPT_CAP)}` : all;
}

/**
 * Where the kept tail starts: at least `keep` messages back, at a user message
 * or at the start of an agent step (an assistant message after tool results),
 * so a tool call is never separated from its result. -1 when no cut fits.
 */
export function cutIndex(messages: readonly ModelMessage[], keep = KEEP_RECENT): number {
  for (let i = Math.max(1, messages.length - keep); i > 0; i--) {
    const m = messages[i];
    if (m.role === "user" || (m.role === "assistant" && messages[i - 1].role === "tool")) return i;
  }
  return -1;
}

export const SUMMARY_SYSTEM = `You compress the earlier part of a coding session so the work can continue in a fresh context. Write a dense summary that another engineer could pick up from:
- The user's goals and every explicit instruction or preference they gave (quote short ones).
- What has been done: files created/changed (paths) and why, commands run and their results.
- Key facts discovered: relevant code locations, APIs, errors and their causes.
- Decisions made and approaches rejected.
- What is still pending or was in progress.
Use terse bullet points under those headings. No preamble.`;

const cache = new Map<string, string>();

function key(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i += 7) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}:${h >>> 0}`;
}

export type Summarizer = (system: string, prompt: string, signal?: AbortSignal) => Promise<string>;

export const modelSummarizer =
  (model: LanguageModel): Summarizer =>
  async (system, prompt, signal) =>
    (await generateText({ model, system, prompt, maxOutputTokens: 4_000, abortSignal: signal })).text;

/** The messages with their older part summarized, or null when they still fit or nothing can be cut. */
export async function summarizeIfNeeded(
  messages: ModelMessage[],
  contextLimit: number,
  summarize: Summarizer,
  signal?: AbortSignal,
): Promise<{ messages: ModelMessage[]; summarized: number } | null> {
  if (approxTokens(messages) < TRIGGER * contextLimit) return null;
  // System messages stay in place at the front.
  const lead = messages.findIndex((m) => m.role !== "system");
  if (lead < 0) return null;
  const system = messages.slice(0, lead);
  const rest = messages.slice(lead);
  const cut = cutIndex(rest);
  if (cut <= 0) return null;
  const head = rest.slice(0, cut);
  const text = transcript(head);
  const k = key(text);
  let summary = cache.get(k);
  if (!summary) {
    try {
      summary = (await summarize(SUMMARY_SYSTEM, text, signal)).trim();
    } catch {
      return null;
    }
    if (!summary) return null;
    cache.set(k, summary);
    if (cache.size > 50) cache.delete(cache.keys().next().value as string);
  }
  return {
    messages: [...system, { role: "user", content: `${SUMMARY_MARKER}\n${summary}` }, ...rest.slice(cut)],
    summarized: head.length,
  };
}
