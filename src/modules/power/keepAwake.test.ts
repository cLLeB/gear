import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: { why: string | null }) => true));
const store = vi.hoisted(() => (state: object) => {
  let s = state;
  const subs = new Set<() => void>();
  return {
    getState: () => s,
    setState: (p: object) => {
      s = { ...s, ...p };
      for (const f of subs) f();
    },
    subscribe: (f: () => void) => {
      subs.add(f);
      return () => subs.delete(f);
    },
  };
});
const agents = vi.hoisted(() => store({ sessions: {} }));
const acp = vi.hoisted(() => store({ engine: "gear", status: "idle", permissions: [], others: [] as { state: string }[] }));
const setting = vi.hoisted(() => ({ on: true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@/modules/agents/store/agentStore", () => ({ useAgentStore: agents }));
vi.mock("@/modules/ai/acp/store", () => ({ useAcpStore: acp }));
vi.mock("@/modules/settings/useFeature", () => ({ getFeature: () => setting.on }));

import { useRuns } from "@/modules/ai/store/runsStore";
import { startKeepAwake, useKeepAwake } from "./keepAwake";

const asked = () => invoke.mock.calls.map((c) => c[1]?.why ?? null);
let stop = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  invoke.mockClear();
  setting.on = true;
  stop = startKeepAwake();
});
afterEach(() => {
  stop();
  useRuns.setState({ runs: {} });
  acp.setState({ engine: "gear", status: "idle", permissions: [], others: [] });
  agents.setState({ sessions: {} });
  useKeepAwake.setState({ byHand: false });
  vi.useRealTimers();
});
const run = (state: "working" | "waiting" | "done") => useRuns.setState({ runs: { a: { state, since: 0 } } });

it("holds while an AI works, across short gaps, and lets go after", () => {
  run("working");
  run("done");
  vi.advanceTimersByTime(5000);
  run("working");
  vi.advanceTimersByTime(60_000);
  expect(asked()).toHaveLength(1);
  run("done");
  vi.advanceTimersByTime(16_000);
  expect(asked()[1]).toBeNull();
});

it("lets the computer sleep while an agent waits for the user", () => {
  agents.setState({ sessions: { 1: { status: "waiting" } } });
  acp.setState({ engine: "claude", status: "working", permissions: [{}] });
  expect(asked()).toEqual([]);
  acp.setState({ permissions: [] });
  expect(asked()).toHaveLength(1);
});

it("holds while a chat left in the background works, not while it waits", () => {
  acp.setState({ others: [{ state: "waiting" }] });
  expect(asked()).toEqual([]);
  acp.setState({ others: [{ state: "waiting" }, { state: "working" }] });
  expect(asked()).toEqual(["An AI agent is working"]);
});

it("stays awake by hand even with the setting off", () => {
  setting.on = false;
  run("working");
  expect(asked()).toEqual([]);
  useKeepAwake.setState({ byHand: true });
  expect(asked()).toEqual(["Kept awake by you"]);
});
