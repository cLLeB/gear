import { beforeEach, describe, expect, it, vi } from "vitest";

const mem = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
} as unknown as Storage;
const disk = new Map<string, unknown>();
const saves = vi.fn();
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = async (k: string) => disk.get(k);
    set = async (k: string, v: unknown) => void disk.set(k, v);
    save = async () => saves();
  },
}));

import { compact, flushHistory, loadHistory, mergeHistory, relativeTime, type SavedConversation, saveHistory, titleFor, upsert } from "./history";
import type { Item } from "./protocol";

const conv = (id: string, updatedAt: number, items: Item[] = [{ kind: "user", text: id }]): SavedConversation => ({ id, agent: "claude", title: id, cwd: "/w", startedAt: 0, updatedAt, items });

describe("agent conversation history", () => {
  it("titles a conversation by its first question, without the open-file note", () => {
    expect(titleFor([{ kind: "user", text: "(I have src/a.py open in the editor.)\n\nWhy does this crash?\nmore" }])).toBe("Why does this crash?");
    expect(titleFor([{ kind: "user", text: "(I have a.py open, with lines 1-2 selected:)\n```\nx\n```\n\nFix it" }])).toBe("Fix it");
    expect(titleFor([])).toBe("New conversation");
  });

  it("keeps the newest first, replaces by id, and never drops conversations", () => {
    let list: SavedConversation[] = [];
    for (let i = 0; i < 35; i++) list = upsert(list, conv(`c${i}`, i));
    expect(list).toHaveLength(35);
    expect(list[0].id).toBe("c34");
    list = upsert(list, conv("c10", 100));
    expect(list[0].id).toBe("c10");
    expect(list.filter((c) => c.id === "c10")).toHaveLength(1);
  });

  it("trims huge tool output but keeps every message", () => {
    const big: Item = { kind: "tool", id: "t", title: "Run", toolKind: "execute", status: "completed", diffs: [], text: "x".repeat(500_000), locations: [] };
    expect(compact([big], 400_000)[0]).toMatchObject({ text: "x".repeat(2000) });
    // Pictures are never saved.
    const pic: Item = { kind: "tool", id: "p", title: "Read a.png", toolKind: "read", status: "completed", diffs: [], text: "", locations: [], images: [{ mimeType: "image/png", data: "x".repeat(1000) }] };
    expect(compact([pic])[0]).not.toHaveProperty("images", expect.anything());
    const many: Item[] = Array.from({ length: 1000 }, (_, i) => ({ kind: "user", text: `message ${i} ${"y".repeat(500)}` }));
    expect(compact(many, 100_000)).toHaveLength(1000);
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

describe("agent history on disk", () => {
  beforeEach(() => {
    disk.clear();
    localStorage.clear();
  });

  it("moves the old capped list into the file once, then reads the file", async () => {
    localStorage.setItem("gear.ai.agentHistory", JSON.stringify([conv("old", 5)]));
    expect((await loadHistory()).map((c) => c.id)).toEqual(["old"]);
    expect(localStorage.getItem("gear.ai.agentHistory")).toBeNull();
    expect((disk.get("conversations") as SavedConversation[]).map((c) => c.id)).toEqual(["old"]);
    saveHistory([conv("new", 9), conv("old", 5)]);
    await flushHistory();
    expect((await loadHistory()).map((c) => c.id)).toEqual(["new", "old"]);
    expect(saves).toHaveBeenCalled();
  });

  it("merges conversations started before the load, newer copy winning", () => {
    const merged = mergeHistory([conv("a", 1), conv("b", 2)], [conv("b", 7), conv("c", 3)]);
    expect(merged.map((c) => `${c.id}@${c.updatedAt}`)).toEqual(["b@7", "c@3", "a@1"]);
  });
});
