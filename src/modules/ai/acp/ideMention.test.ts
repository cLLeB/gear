import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { linkedCount, mentionNotice, noteLinked, noteUnlinked, whenLinked } from "./ideMention";

// The lines of "one\ntwo\nthree\n".
const lineAt = (p: number) => (p < 4 ? { number: 1, from: 0 } : p < 8 ? { number: 2, from: 4 } : p < 14 ? { number: 3, from: 8 } : { number: 4, from: 14 });
const editor = (from: number, to: number) => ({ path: "C:/w/a.ts", view: { state: { selection: { main: { from, to } }, doc: { lineAt } } } });

describe("mentioning in Claude Code", () => {
  it("names the file, and the selected lines from 0", () => {
    const n = JSON.parse(mentionNotice(editor(5, 10))!);
    expect(n.method).toBe("at_mentioned");
    expect(n.params).toMatchObject({ lineStart: 1, lineEnd: 2 });
    expect(n.params.filePath).toMatch(/a\.ts$/);
  });

  it("leaves out the line a selection only reaches the start of", () => {
    expect(JSON.parse(mentionNotice(editor(0, 8))!).params).toMatchObject({ lineStart: 0, lineEnd: 1 });
  });

  it("mentions just the file without a selection, and nothing without a file", () => {
    expect(JSON.parse(mentionNotice(editor(3, 3))!).params).not.toHaveProperty("lineStart");
    expect(mentionNotice(null)).toBeNull();
  });

  it("knows when a Claude Code has linked", async () => {
    vi.useFakeTimers();
    const linked = whenLinked(10_000);
    noteLinked(1);
    noteLinked(1);
    expect(linkedCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1500);
    await expect(linked).resolves.toBe(true);
    noteUnlinked(1);
    const none = whenLinked(100);
    await vi.advanceTimersByTimeAsync(150);
    await expect(none).resolves.toBe(false);
    vi.useRealTimers();
  });
});
