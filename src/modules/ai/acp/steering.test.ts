import { beforeEach, describe, expect, it, vi } from "vitest";

const agent = vi.hoisted(() => ({ emit: (_: unknown) => {}, h: null as unknown as { onUpdate: (s: string, u: unknown) => void; onPermission: (r: unknown) => Promise<unknown>; onElicitation: (r: unknown) => Promise<unknown>; onElicitationDone: (id: string) => void; writeTextFile: (p: string, c: string, s: string) => Promise<void> }, forks: [] as string[], closed: [] as string[], modes: [] as string[][], replay: () => {}, opened: [] as unknown[], canSteer: true, running: true, made: 0, cwds: [] as string[], prompts: [] as string[], steered: [] as string[], end: [] as ((r: string) => void)[], cancels: 0 }));

vi.mock("./client", () => ({
  RpcError: class extends Error {},
  sliceLines: (t: string) => t,
  AcpClient: class {
    alive = true;
    constructor(_: unknown, h: typeof agent.h) {
      agent.made++;
      agent.h = h;
      agent.emit = (u) => h.onUpdate("s", u);
    }
    info = { agentCapabilities: { loadSession: true } };
    loadSession = async () => {
      agent.replay();
      return {};
    };
    get canSteer() {
      return agent.canSteer;
    }
    start = async () => this.info;
    newSession = async (cwd: string) => {
      agent.cwds.push(cwd);
      return { sessionId: "s" };
    };
    forkSession = async (from: string) => {
      agent.forks.push(from);
      return { sessionId: "f", modes: { currentModeId: "bypassPermissions", availableModes: [{ id: "default" }, { id: "bypassPermissions" }] } };
    };
    closeSession = async (id: string) => {
      agent.closed.push(id);
    };
    stop = async () => {};
    setMode = async (s: string, m: string) => {
      agent.modes.push([s, m]);
    };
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
vi.mock("@/app/appBridge", () => ({ app: () => ({ workspaceRoot: () => "C:/w", openTerminal: (o: unknown) => agent.opened.push(o) }) }));
const copies = vi.hoisted(() => ({ deleted: [] as string[], asked: 0 }));
vi.mock("../lib/worktreeAgent", () => ({
  makeCopy: async () => ({ root: "C:/copy/sub", copy: { repo: "C:/w", top: "C:/w", folder: "C:/copy", branch: "gear/claude-code-1", base: "b1" } }),
  deleteCopy: async (c: { folder: string }) => copies.deleted.push(c.folder) > 0,
  discardCopy: async (s: { copy: { folder: string } }, release: () => Promise<void>) => {
    copies.asked++;
    await release();
    return copies.deleted.push(s.copy.folder) > 0;
  },
}));
const tauri = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (...a: unknown[]) => {
    tauri.calls.push(a);
    return null;
  },
}));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock("sonner", () => ({
  toast: {
    loading: (t: string) => toasts.push(`loading: ${t}`),
    dismiss: () => {},
    error: () => {},
    info: () => {},
    success: (t: string) => toasts.push(`success: ${t}`),
  },
}));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = async () => undefined;
    set = async () => {};
    save = async () => {};
  },
}));

const { onOtherChat, useAcpStore } = await import("./store");
const { useAside } = await import("../lib/aside");
const st = () => useAcpStore.getState();
const said = () => st().items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text);
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("a message written while the agent works", () => {
  beforeEach(async () => {
    await st().newChat();
    // Chats a test left working stop, as they would from the chat list.
    for (const o of st().others) st().stopOther(o.id);
    await settle();
    Object.assign(agent, { made: 0, cwds: [], canSteer: true, running: true, prompts: [], steered: [], end: [], cancels: 0, forks: [], closed: [], modes: [], opened: [], replay: () => {} });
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

  it("works in its own copy of the project when asked before the first message", async () => {
    st().warmUp();
    await settle();
    await st().ownCopy(true);
    await settle();
    // Started ahead of time in the project, then again in the copy.
    expect([agent.cwds, st().copy?.root]).toEqual([["C:/w", "C:/copy/sub"], "C:/copy/sub"]);
    void st().send("fix it");
    await settle();
    expect(agent.made).toBe(2);
    expect(agent.prompts[0]).toMatch(/^<note>You work in your own copy of the project, a git worktree at C:\/copy,[\s\S]*C:\/w\.<\/note>\n\nfix it$/);
    expect(said()).toEqual(["fix it"]);
    agent.end.shift()?.("end_turn");
    await settle();
    const saved = st().history.find((h) => h.title === "fix it");
    expect([saved?.cwd, saved?.copy?.branch]).toEqual(["C:/copy/sub", "gear/claude-code-1"]);
    // A new chat works in the project again; the copy stays with its chat.
    await st().newChat();
    expect([st().copy, copies.deleted]).toEqual([null, []]);
    await st().openSaved(saved?.id ?? "");
    expect(st().copy?.folder).toBe("C:/copy");
    st().deleteSaved(saved?.id ?? "");
    await settle();
    expect([copies.asked, copies.deleted, st().history.some((h) => h.id === saved?.id)]).toEqual([1, ["C:/copy"], false]);
  });

  it("starts a task in a new chat with its own copy, and the chat shown stays", async () => {
    void st().send("here");
    await settle();
    const id = await st().startAside("on the side");
    await settle();
    expect([said(), st().copy, agent.cwds, agent.prompts.slice(-1)[0]]).toEqual([["here"], null, ["C:/w", "C:/copy/sub"], expect.stringMatching(/<\/note>\n\non the side$/)]);
    expect(st().others).toEqual([{ id, engine: "claude", title: "on the side", state: "working" }]);
    expect(st().history.find((h) => h.id === id)?.copy?.folder).toBe("C:/copy");
  });

  it("answers a question on the side from a copy of the conversation, and the chat goes on as it was", async () => {
    void st().send("long job");
    await settle();
    const asked = st().askOnTheSide("what does --force do?");
    await settle();
    expect([agent.forks, agent.modes, agent.prompts.length]).toEqual([["s"], [["f", "default"]], 2]);
    expect(agent.prompts[1]).toMatch(/^<note>[\s\S]*<\/note>\n\nwhat does --force do\?$/);
    agent.h.onUpdate("f", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "It skips the check." } });
    say("still on it");
    expect(useAside.getState().aside).toMatchObject({ chat: st().shownId(), title: "what does --force do?", answer: "It skips the check.", state: "answering" });
    // It only looks: anything else is refused without asking.
    expect(await agent.h.onPermission({ sessionId: "f", toolCall: { toolCallId: "t" }, options: [{ optionId: "ok", kind: "allow_once" }, { optionId: "no", kind: "reject_once" }] })).toEqual({ outcome: "selected", optionId: "no" });
    await expect(agent.h.writeTextFile("C:/w/a.txt", "x", "f")).rejects.toThrow();
    expect(st().permissions).toEqual([]);
    agent.end[1]("end_turn");
    await asked;
    await settle();
    expect(useAside.getState().aside?.state).toBe("done");
    expect([talk(), st().status, agent.closed, tauri.calls.filter((c) => c[0] === "claude_session_forget")]).toEqual([["long job", "still on it"], "working", ["f"], [["claude_session_forget", { id: "f" }]]]);
  });

  it("carries on in a terminal, and picks up what was said there when continued here", async () => {
    void st().send("start");
    await settle();
    say("begun");
    agent.end.shift()?.("end_turn");
    await settle();
    const id = st().shownId();
    await st().toTerminal();
    expect([agent.opened, st().viewing, st().history.find((h) => h.id === id)?.inTerminal]).toEqual([[{ cwd: "C:/w", command: "claude --resume s" }], id, true]);
    // Not reopened ahead of time: it would miss what the terminal adds.
    agent.made = 0;
    st().warmUp();
    await settle();
    expect(agent.made).toBe(0);
    agent.replay = () => {
      for (const [who, text] of [["user", "start"], ["agent", "begun"], ["user", "in the terminal"], ["agent", "done there"]])
        agent.emit({ sessionUpdate: `${who}_message_chunk`, content: { type: "text", text }, messageId: text });
    };
    void st().send("back here");
    await settle();
    expect(talk()).toEqual(["start", "begun", "in the terminal", "done there", "Carried on in the terminal up to here.", "back here"]);
    expect([st().viewing, st().history.find((h) => h.id === id)?.inTerminal]).toEqual([null, undefined]);
  });

  it("connects Remote Control between turns, with its link kept out of the chat", async () => {
    void st().send("start");
    await settle();
    // Claude Code takes it only between turns: asked now, it waits.
    await st().remoteControl(true);
    expect([st().remote, agent.prompts]).toEqual(["soon", ["start"]]);
    agent.end.shift()?.("end_turn");
    await settle();
    expect(agent.prompts).toEqual(["start", "/remote-control"]);
    say("Remote Control is active. Continue this session from claude.ai/code or the Claude mobile app:");
    say("https://claude.ai/code/session_1");
    agent.end.shift()?.("end_turn");
    await settle();
    expect([st().remote, talk(), st().status]).toEqual(["https://claude.ai/code/session_1", ["start"], "idle"]);
    // A message written on the phone, and the work it starts.
    agent.emit({ sessionUpdate: "user_message_chunk", content: { type: "text", text: "from the phone" }, messageId: "p" });
    say("on it", "q");
    expect([st().status, st().autonomous, talk(), st().items.find((i) => i.kind === "user" && i.text === "from the phone")]).toEqual(["working", true, ["start", "from the phone", "on it"], { kind: "user", text: "from the phone", remote: true }]);
    agent.emit({ sessionUpdate: "usage_update", used: 1, size: 2, cost: { amount: 0, currency: "USD" } });
    await settle();
    expect(st().status).toBe("idle");
    void st().remoteControl(false);
    await settle();
    say("Remote Control is off. Run /remote-control to reconnect.");
    agent.end.shift()?.("end_turn");
    await settle();
    expect([agent.prompts.slice(-1), st().remote, talk()]).toEqual([["/remote-control off"], null, ["start", "from the phone", "on it"]]);
  });

  it("asks before opening an MCP server's sign-in page, and says when it went through", async () => {
    void st().send("start");
    await settle();
    toasts.length = 0;
    const page = { sessionId: "s", mode: "url", message: "Authenticate with MCP server linear", url: "https://mcp.linear.app/authorize", elicitationId: "e1" };
    // Not a web page: never shown, never opened.
    expect(await agent.h.onElicitation({ ...page, url: "file:///C:/x.exe", elicitationId: "e0" })).toEqual({ action: "decline" });
    const answered = agent.h.onElicitation(page);
    await settle();
    expect(st().questions.map((q) => q.request.elicitationId)).toEqual(["e1"]);
    st().answerQuestion(st().questions[0].id, { action: "accept" });
    expect(await answered).toEqual({ action: "accept" });
    await settle();
    agent.h.onElicitationDone("e1");
    await settle();
    expect([st().questions, toasts]).toEqual([[], ["loading: Sign in to linear in your browser", "success: Signed in to linear"]]);
    // Signed in some other way while the card waited: the card goes.
    const other = agent.h.onElicitation({ ...page, elicitationId: "e2" });
    await settle();
    agent.h.onElicitationDone("e2");
    expect([await other, st().questions]).toEqual([{ action: "cancel" }, []]);
    agent.end.shift()?.("end_turn");
  });

  it("goes back to the project when the copy is turned off before the first message", async () => {
    copies.deleted = [];
    await st().ownCopy(true);
    await st().ownCopy(false);
    void st().send("here");
    await settle();
    expect([st().copy, copies.deleted, agent.cwds.slice(-1)[0], agent.prompts]).toEqual([null, ["C:/copy"], "C:/w", ["here"]]);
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
