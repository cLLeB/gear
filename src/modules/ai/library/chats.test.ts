import { expect, it } from "vitest";
import { upsert } from "../acp/history";
import { listChats, searchChats, toMarkdown, turnsOfItems, turnsOfMessages } from "./chats";

const sessions = [
  { id: "1", title: "Fix the login bug", createdAt: 1, updatedAt: 10 },
  { id: "2", title: "New chat", createdAt: 1, updatedAt: 99 },
];
const conv = (id: string, updatedAt: number, extra = {}) => ({ id, agent: "claude" as const, title: `Chat ${id}`, cwd: "C:\\w\\shop", startedAt: 0, updatedAt, items: [], ...extra });

it("lists both kinds, pinned first, without empty chats", () => {
  const l = listChats(sessions, [conv("a", 20), conv("b", 5, { pinned: true })], () => "Claude Code");
  expect(l.map((c) => c.key)).toEqual(["a:b", "a:a", "g:1"]);
  expect(l[0]).toMatchObject({ engine: "Claude Code", folder: "shop" });
});

it("finds words in the conversation and shows where", () => {
  const l = listChats(sessions, [conv("a", 20)], () => "Claude Code");
  const text: Record<string, string> = { "g:1": "the session cookie expires", "a:a": "We moved to a cookie based login yesterday" };
  const hits = searchChats("cookie login", l, (k) => text[k]);
  expect(hits.map((h) => h.chat.key)).toEqual(["g:1", "a:a"]);
  expect(hits[1].snippet).toMatch(/cookie based login/);
  expect(searchChats("shop", l, () => "").map((h) => h.chat.key)).toEqual(["a:a"]);
  expect(searchChats("zebra", l, (k) => text[k])).toEqual([]);
});

it("reads what was said, without attachments and commands", () => {
  const user = '<Gear-command name="x" />\n\n<snippet name="x">\nlong\n</snippet>\n\n<file name="a.ts" mediaType="t">\ncode\n</file>\n\nPlease review';
  expect(turnsOfMessages([{ id: "1", role: "user", parts: [{ type: "text", text: user }] }, { id: "2", role: "assistant", parts: [{ type: "text", text: "Done" }] }])).toEqual([{ who: "you", text: "Please review" }, { who: "ai", text: "Done" }]);
  const turns = turnsOfItems([{ kind: "user", text: "hi" }, { kind: "agent", text: "a" }, { kind: "thought", text: "t" }, { kind: "agent", text: "b" }]);
  expect(turns).toEqual([{ who: "you", text: "hi" }, { who: "ai", text: "a\n\nb" }]);
  expect(toMarkdown("T", turns, "Codex")).toBe("# T\n\n## You\n\nhi\n\n## Codex\n\na\n\nb\n");
});

it("keeps a chat's own name and pin while it goes on", () => {
  const list = upsert([conv("a", 1, { title: "Mine", renamed: true, pinned: true })], conv("a", 2));
  expect(list[0]).toMatchObject({ title: "Mine", pinned: true, updatedAt: 2 });
});
