import { describe, expect, it } from "vitest";
import { compact, relativeTime, type SavedConversation, titleFor, upsert } from "./history";
import type { Item } from "./protocol";

const conv = (id: string, updatedAt: number, items: Item[] = [{ kind: "user", text: id }]): SavedConversation => ({ id, agent: "claude", title: id, cwd: "/w", startedAt: 0, updatedAt, items });

describe("agent conversation history", () => {
  it("titles a conversation by its first question, without the open-file note", () => {
    expect(titleFor([{ kind: "user", text: "(I have src/a.py open in the editor.)\n\nWhy does this crash?\nmore" }])).toBe("Why does this crash?");
    expect(titleFor([{ kind: "user", text: "(I have a.py open, with lines 1-2 selected:)\n```\nx\n```\n\nFix it" }])).toBe("Fix it");
    expect(titleFor([])).toBe("New conversation");
  });

  it("keeps the newest first, replaces by id, and caps the list", () => {
    let list: SavedConversation[] = [];
    for (let i = 0; i < 35; i++) list = upsert(list, conv(`c${i}`, i));
    expect(list).toHaveLength(30);
    expect(list[0].id).toBe("c34");
    list = upsert(list, conv("c10", 100));
    expect(list[0].id).toBe("c10");
    expect(list.filter((c) => c.id === "c10")).toHaveLength(1);
  });

  it("trims huge tool output before saving", () => {
    const big: Item = { kind: "tool", id: "t", title: "Run", toolKind: "execute", status: "completed", diffs: [], text: "x".repeat(500_000), locations: [] };
    const out = compact([big]);
    expect(out[0].kind === "tool" && out[0].text.length).toBe(2000);
  });

  it("formats times", () => {
    const now = 10_000_000_000;
    expect(relativeTime(now - 5_000, now)).toBe("just now");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe("3 h ago");
    expect(relativeTime(now - 30 * 3_600_000, now)).toBe("yesterday");
  });
});

import { storableChanges } from "./history";

describe("changes kept with a chat", () => {
  it("leaves out files that would not fit", () => {
    const big = { path: "/w/big.txt", original: "x".repeat(200), current: "y".repeat(200) };
    const small = { path: "/w/a.py", original: "a", current: "b" };
    expect(storableChanges([big, small], 300).map((c) => c.path)).toEqual(["/w/a.py"]);
    expect(storableChanges([small, { path: "/w/new.py", original: null, current: "z" }], 300)).toHaveLength(2);
  });
});
