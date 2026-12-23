import { describe, expect, it } from "vitest";
import type { SavedConversation } from "../acp/history";
import { listChats, turnsOfItems } from "./chats";
import { asSaved, notInGear } from "./terminal";

const s = { agent: "claude" as const, id: "abc", title: "Fix login", cwd: "C:\\w\\app", modified: 5 };

describe("sessions from the terminal", () => {
  it("become a chat that Claude Code can resume, once", () => {
    const saved = asSaved(s, [{ who: "you", text: "hi" }, { who: "ai", text: "yo" }], true);
    expect(saved).toMatchObject({ agent: "claude", sessionId: "abc", cwd: "C:\\w\\app", title: "Fix login" });
    expect(asSaved({ ...s, agent: "codex" }, [], false)).toMatchObject({ id: "cx-abc", agent: "codex" });
    expect(turnsOfItems(saved.items)).toEqual([{ who: "you", text: "hi" }, { who: "ai", text: "yo" }]);
    expect(notInGear([s, { ...s, id: "other" }], [saved]).map((x) => x.id)).toEqual(["other"]);
  });
  it("are listed with the others, by time", () => {
    const h = [{ id: "x", agent: "codex", title: "Mine", cwd: null, startedAt: 0, updatedAt: 9, items: [] }] as SavedConversation[];
    expect(listChats([], h, () => "Codex", [s]).map((c) => [c.kind, c.title, c.folder])).toEqual([["agent", "Mine", undefined], ["terminal", "Fix login", "app"]]);
  });
});
