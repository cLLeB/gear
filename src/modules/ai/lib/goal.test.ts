import type { UIMessage } from "ai";
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ answer: "", sent: [] as string[], messages: [] as unknown[] }));
vi.mock("../acp/store", () => ({ useAcpStore: { getState: () => ({ items: [], send: async (t: string) => void h.sent.push(t) }) } }));
vi.mock("../store/chatStore", () => ({ getOrCreateChat: () => ({ messages: h.messages }) }));
vi.mock("./oneShot", () => ({ generateOneShot: vi.fn(async () => h.answer) }));
vi.mock("./sessionPlace", () => ({ sendOnIn: async (_id: string, t: string) => void h.sent.push(t) }));
vi.mock("./usage", () => ({ overLimit: () => null }));

import { checkGoal, dropGoal, MAX_ROUNDS, pauseGoal, readJudgement, recentWork, setGoal, useGoals } from "./goal";

const goal = () => useGoals.getState().goals.a;
const say = (met: boolean, why = "w", stuck = false) => {
  h.answer = JSON.stringify({ met, stuck, why });
};
beforeEach(() => {
  h.sent.length = 0;
  dropGoal("a");
});

it("sends the AI on until the goal is met", async () => {
  expect(await checkGoal("a")).toBe(false);
  setGoal("a", "tests pass");
  say(false, "two tests fail");
  expect(await checkGoal("a")).toBe(true);
  expect(h.sent[0]).toContain("two tests fail");
  expect(goal()).toMatchObject({ round: 1, state: "working" });
  say(true, "all green");
  expect(await checkGoal("a")).toBe(false);
  expect(goal()).toMatchObject({ round: 2, state: "met", note: "all green" });
  // Later messages in the chat aren't about it any more.
  expect(await checkGoal("a")).toBe(false);
  expect(h.sent).toHaveLength(1);
});

it("stops when stuck, after enough rounds, and when the user stops it", async () => {
  setGoal("a", "g");
  say(false, "needs a password", true);
  expect(await checkGoal("a")).toBe(false);
  expect(goal()?.state).toBe("stuck");
  setGoal("a", "g");
  say(false);
  let rounds = 0;
  while (await checkGoal("a")) rounds++;
  expect(rounds).toBe(MAX_ROUNDS - 1);
  setGoal("a", "g");
  pauseGoal("a");
  expect(await checkGoal("a")).toBe(false);
});

it("dropping the goal during the check doesn't send the AI on", async () => {
  setGoal("a", "g");
  say(false);
  const p = checkGoal("a");
  dropGoal("a");
  expect(await p).toBe(false);
  expect(h.sent).toEqual([]);
});

it("goes on when the check's answer makes no sense once, not twice", async () => {
  setGoal("a", "g");
  h.answer = "hmm";
  expect(await checkGoal("a")).toBe(true);
  // Twice in a row, nobody is checking.
  expect(await checkGoal("a")).toBe(false);
  expect(useGoals.getState().goals.a.state).toBe("stuck");
  expect(readJudgement('Sure: {"met": true, "why": "x"} ok')).toEqual({ met: true, stuck: false, why: "x" });
  expect(readJudgement('{"met": "yes"}')).toBeNull();
});

it("shows the check what ran and what came out, the latest part of it", () => {
  const m = [
    { id: "1", role: "user", parts: [{ type: "text", text: "do" }] },
    { id: "2", role: "assistant", parts: [{ type: "tool-bash_run", toolCallId: "x", state: "output-available", input: { command: "npm test" }, output: { exit_code: 1 } }, { type: "text", text: "done" }] },
  ] as unknown as UIMessage[];
  const w = recentWork(m);
  expect(w).toContain('TOOL bash_run {"command":"npm test"}\n=> {"exit_code":1}');
  expect(w.endsWith("AI: done")).toBe(true);
  expect(recentWork(m, 8)).toMatch(/^\[…earlier left out\]/);
});
