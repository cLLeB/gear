import { beforeEach, describe, expect, it, vi } from "vitest";

const agent = vi.hoisted(() => ({ emit: (_: unknown) => {}, canSteer: true, running: true, made: 0, prompts: [] as string[], steered: [] as string[], end: [] as ((r: string) => void)[], cancels: 0 }));

vi.mock("./client", () => ({
  RpcError: class extends Error {},
  sliceLines: (t: string) => t,
  AcpClient: class {
    alive = true;
    constructor(_: unknown, h: { onUpdate: (s: string, u: unknown) => void }) {
      agent.made++;
      agent.emit = (u) => h.onUpdate("s", u);
    }
    info = { agentCapabilities: { loadSession: true } };
    loadSession = async () => ({});
    get canSteer() {
      return agent.canSteer;
    }
    start = async () => this.info;
    newSession = async () => ({ sessionId: "s" });
    stop = async () => {};
    setMode = async () => {};
    cancel() {
      agent.cancels++;
      agent.end.shift()?.("cancelled");
    }
    prompt(_: string, p: { text: string }[]) {
      agent.prompts.push(p[0].text);
      return new Promise((r) => agent.end.push(r));
    }
    async steer(_: string, p: { text: string }[]) {
      if (agent.running) agent.steered.push(p[0].text);
      return agent.running;
    }
  },
}));
vi.mock("@/app/appBridge", () => ({ app: () => ({ workspaceRoot: () => "C:/w" }) }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = async () => undefined;
    set = async () => {};
    save = async () => {};
  },
}));

const { onOtherChat, useAcpStore } = await import("./store");
const st = () => useAcpStore.getState();
const said = () => st().items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text);
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("a message written while the agent works", () => {
  beforeEach(async () => {
    await st().newChat();
    // Chats a test left working stop, as they would from the chat list.
    for (const o of st().others) st().stopOther(o.id);
    await settle();
    Object.assign(agent, { made: 0, canSteer: true, running: true, prompts: [], steered: [], end: [], cancels: 0 });
    useAcpStore.setState({ engine: "claude", status: "idle", items: [], queued: [] });
  });

  const say = (text: string, messageId?: string) => agent.emit({ sessionUpdate: "agent_message_chunk", content: { type: "text", text }, messageId });
  const talk = () => st().items.map((i) => (i as { text?: string }).text || i.kind);

  it("starts the agent ahead of the first message without showing it, and the message uses it", async () => {
    st().warmUp();
    expect(st().status).toBe("idle");
    void st().send("hi");
    expect(st().status).toBe("starting");
    await settle();
    expect([agent.made, agent.prompts, st().status]).toEqual([1, ["hi"], "working"]);
    st().warmUp();
    expect(agent.made).toBe(1);
  });

  it("reopens an earlier chat's session ahead of time, and carries on with it", async () => {
    st().adopt({ id: "old", agent: "claude", title: "before", cwd: "C:/w", startedAt: 1, updatedAt: 1, sessionId: "s", items: [{ kind: "user", text: "before" }] });
    await st().openSaved("old");
    st().warmUp();
    await settle();
    expect([agent.made, st().status, st().viewing]).toEqual([1, "idle", "old"]);
    void st().send("again");
    await settle();
    expect([agent.made, agent.prompts, said()]).toEqual([1, ["again"], ["before", "again"]]);
    st().deleteSaved("old");
  });

  it("keeps working on its own after a new chat, and comes back when opened", async () => {
    void st().send("long job");
    await settle();
    await st().newChat();
    expect([st().status, said(), st().others.map((o) => o.state)]).toEqual(["idle", [], ["working"]]);
    say("half way");
    const id = st().others[0].id;
    await st().openSaved(id);
    expect([st().status, said(), talk().slice(-1)[0], st().others]).toEqual(["working", ["long job"], "half way", []]);
  });

  it("tells when a chat on its own is done, and lets its agent go", async () => {
    const heard: string[] = [];
    const off = onOtherChat((e) => heard.push(`${e.kind}: ${e.text}`));
    void st().send("long job");
    await settle();
    await st().newChat();
    say("all done");
    agent.end.shift()?.("end_turn");
    await settle();
    off();
    const saved = st().history.find((h) => h.title === "long job");
    expect([heard, st().others, st().items, saved?.items.map((i) => (i as { text?: string }).text)]).toEqual([["finished: all done"], [], [], ["long job", "all done"]]);
  });

  it("sends what waited once its turn ends, even on its own", async () => {
    void st().send("one");
    await settle();
    agent.running = false;
    void st().send("two");
    await settle();
    await st().newChat();
    agent.end.shift()?.("end_turn");
    await settle();
    expect([agent.prompts, st().others.map((o) => o.state)]).toEqual([["one", "two"], ["working"]]);
    agent.end.shift()?.("end_turn");
    await settle();
    expect(st().others).toEqual([]);
  });

  it("is handed over at once and joins the conversation where it was read", async () => {
    void st().send("start");
    await settle();
    say("one ", "a");
    await st().send("also this");
    expect(agent).toMatchObject({ prompts: ["start"], steered: ["also this"], cancels: 0 });
    say("two", "a");
    expect(st().queued).toMatchObject([{ text: "also this", steering: "given" }]);
    say("ok", "b");
    expect(talk()).toEqual(["start", "one two", "also this", "ok"]);
    expect(st().queued).toEqual([]);
  });

  it("counts a tool started after another finished as the next step", async () => {
    void st().send("start");
    await settle();
    agent.emit({ sessionUpdate: "tool_call", toolCallId: "1", title: "Run", status: "pending" });
    await st().send("also this");
    agent.emit({ sessionUpdate: "tool_call", toolCallId: "2", title: "Read", status: "pending" });
    expect(st().queued).toHaveLength(1);
    agent.emit({ sessionUpdate: "tool_call_update", toolCallId: "1", status: "completed" });
    agent.emit({ sessionUpdate: "tool_call", toolCallId: "3", title: "Edit", status: "pending" });
    expect(talk()).toEqual(["start", "tool", "tool", "also this", "tool"]);
  });

  it("interrupts with Send now, once", async () => {
    void st().send("start");
    await settle();
    say("one", "a");
    await st().send("stop that");
    st().sendQueuedNow(st().queued[0].id);
    await settle();
    expect(agent).toMatchObject({ prompts: ["start", "stop that"], cancels: 1 });
    expect(talk()).toEqual(["start", "one", "stop that"]);
    expect(st().queued).toEqual([]);
  });

  it("isn't lost when the turn ends without another step", async () => {
    void st().send("start");
    await settle();
    say("one", "a");
    await st().send("also this");
    agent.end.shift()?.("end_turn");
    await settle();
    expect(agent.prompts).toEqual(["start"]);
    expect(talk()).toEqual(["start", "one", "also this"]);
  });

  it("waits when it can't, and Send now stops the turn for it", async () => {
    agent.canSteer = false;
    void st().send("start");
    await settle();
    await st().send("first");
    await st().send("second");
    expect(st().queued.map((q) => q.text)).toEqual(["first", "second"]);
    st().sendQueuedNow(st().queued[1].id);
    await settle();
    expect(agent).toMatchObject({ prompts: ["start", "second"], cancels: 1 });
    expect(st().queued.map((q) => q.text)).toEqual(["first"]);
  });

  it("is shown once and sent once when the turn had just ended", async () => {
    void st().send("start");
    await settle();
    agent.running = false;
    await st().send("late");
    expect(st().queued.map((q) => q.text)).toEqual(["late"]);
    agent.end.shift()?.("end_turn");
    await settle();
    expect(agent.prompts).toEqual(["start", "late"]);
    expect(said()).toEqual(["start", "late"]);
  });
});
