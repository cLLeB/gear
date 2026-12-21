import type { ModelMessage } from "ai";
import { describe, expect, it, vi } from "vitest";
import { cutIndex, SUMMARY_MARKER, summarizeIfNeeded, transcript } from "./summarize";

const user = (t: string): ModelMessage => ({ role: "user", content: t });
const asst = (t: string): ModelMessage => ({ role: "assistant", content: [{ type: "text", text: t }] });
const call = (id: string): ModelMessage => ({ role: "assistant", content: [{ type: "tool-call", toolCallId: id, toolName: "read_file", input: { path: "a.ts" } }] });
const result = (id: string, out: string): ModelMessage => ({
  role: "tool",
  content: [{ type: "tool-result", toolCallId: id, toolName: "read_file", output: { type: "text", value: out } }],
});

function conversation(turns: number, size = 400): ModelMessage[] {
  const out: ModelMessage[] = [{ role: "system", content: "sys" }];
  for (let i = 0; i < turns; i++) out.push(user(`ask ${i}`), call(`c${i}`), result(`c${i}`, "x".repeat(size)), asst(`done ${i}`));
  return out;
}

describe("summarizing compaction", () => {
  it("leaves conversations that fit alone", async () => {
    const summarize = vi.fn();
    expect(await summarizeIfNeeded(conversation(3), 1_000_000, summarize)).toBeNull();
    expect(summarize).not.toHaveBeenCalled();
  });

  it("summarizes the older part and keeps recent turns and the system prompt", async () => {
    const msgs = conversation(20);
    const summarize = vi.fn(async () => "- user wants X\n- edited a.ts");
    const out = await summarizeIfNeeded(msgs, 2_000, summarize);
    expect(out).not.toBeNull();
    const kept = out!.messages;
    expect(kept[0]).toEqual({ role: "system", content: "sys" });
    expect(kept[1]).toEqual({ role: "user", content: `${SUMMARY_MARKER}\n- user wants X\n- edited a.ts` });
    // The kept tail starts on a user turn and ends where the conversation ends.
    expect(kept[2].role).toBe("user");
    expect(kept[kept.length - 1]).toEqual(msgs[msgs.length - 1]);
    expect(out!.summarized + kept.length - 2).toBe(msgs.length - 1);
    // Same older part again: the cached summary is reused.
    await summarizeIfNeeded(msgs, 2_000, summarize);
    expect(summarize).toHaveBeenCalledTimes(1);
  });

  it("never splits a tool call from its result", () => {
    const msgs = [user("a"), call("1"), result("1", "r"), call("2"), result("2", "r"), asst("ok"), user("b"), asst("fine")];
    // Between agent steps (after a tool result) is a safe place to cut…
    expect(cutIndex(msgs, 3)).toBe(5);
    // …but never between a tool call and its result.
    expect(cutIndex(msgs, 4)).toBe(3);
    expect(cutIndex([user("only"), asst("x")], 1)).toBe(-1);
  });

  it("keeps going without a summary when the summarizer fails", async () => {
    expect(await summarizeIfNeeded(conversation(20, 401), 2_000, async () => Promise.reject(new Error("rate limited")))).toBeNull();
  });

  it("writes a readable transcript with clipped tool output", () => {
    const t = transcript([user("hi"), call("1"), result("1", "y".repeat(5_000))]);
    expect(t).toContain("USER: hi");
    expect(t).toContain('TOOL CALL read_file: {"path":"a.ts"}');
    expect(t).toMatch(/more chars\]/);
  });
});
