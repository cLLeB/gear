import { describe, expect, it } from "vitest";
import { applyUpdate, autoAnswer, formContent, formFields, isAuthError, type Item, lastAgentText, openablePage, placeCursor, type SessionUpdate, signInServer, subagentSteps, suggestedPrompt } from "./protocol";

// A big module: loaded before the tests, whose time is limited.
const { sliceLines } = await import("./client");

const fold = (updates: SessionUpdate[], start: Item[] = []) => updates.reduce(applyUpdate, start);

describe("ACP conversation reducer", () => {
  it("streams a command's output into its card and keeps how it ended", () => {
    const id = "t9";
    const live = (data: string) => ({ sessionUpdate: "tool_call_update", toolCallId: id, _meta: { terminal_output_delta: { terminal_id: id, data } } }) as SessionUpdate;
    let items = fold([{ sessionUpdate: "tool_call", toolCallId: id, title: "npm test", kind: "execute", status: "pending", content: [{ type: "terminal", terminalId: id }] }, live("line1\n"), live("line2\n")]);
    expect(items[0]).toMatchObject({ text: "line1\nline2\n", status: "pending" });
    items = fold([{ sessionUpdate: "tool_call_update", toolCallId: id, _meta: { terminal_output: { terminal_id: id, data: "line1\nline2" } } } as SessionUpdate, { sessionUpdate: "tool_call_update", toolCallId: id, status: "failed", _meta: { terminal_exit: { terminal_id: id, exit_code: 2 } } } as SessionUpdate], items);
    expect(items[0]).toMatchObject({ text: "line1\nline2", status: "failed", exitCode: 2 });
  });
  it("keeps the picture a tool returned through its later updates", () => {
    const shot = { type: "content", content: { type: "image", data: "iVBORw0", mimeType: "image/png" } };
    const items = fold([
      { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read File", kind: "read", status: "pending", content: [] },
      { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [shot] } as SessionUpdate,
      { sessionUpdate: "tool_call_update", toolCallId: "t1", title: "Read shot.png" },
    ]);
    expect(items[0]).toMatchObject({ title: "Read shot.png", text: "", images: [{ mimeType: "image/png", data: "iVBORw0" }] });
  });
  it("keeps separate replies apart and streamed pieces together", () => {
    const say = (text: string, messageId: string) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text }, messageId }) as const;
    const items = [say("one ", "a"), say("two", "a"), say("PINE", "b"), say("APPLE", "b")].reduce<Item[]>((all, u) => applyUpdate(all, u), []);
    expect(items).toEqual([{ kind: "agent", text: "one two\n\nPINEAPPLE", messageId: "b" }]);
  });
  it("joins streamed message and thought chunks", () => {
    const items = fold([
      { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Looking " } },
      { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "around." } },
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello" } },
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text: ", world" } },
    ]);
    expect(items).toEqual([
      { kind: "thought", text: "Looking around." },
      { kind: "agent", text: "Hello, world" },
    ]);
  });

  it("tracks a tool call through its updates, keeping diffs and output", () => {
    const items = fold([
      { sessionUpdate: "tool_call", toolCallId: "t1", title: "Edit src/a.ts", kind: "edit", status: "pending" },
      { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "in_progress", content: [{ type: "diff", path: "src/a.ts", oldText: "a", newText: "b" }], locations: [{ path: "src/a.ts", line: 3 }] },
      { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" },
      { sessionUpdate: "tool_call", toolCallId: "t2", title: "Run tests", kind: "execute" },
      { sessionUpdate: "tool_call_update", toolCallId: "t2", status: "failed", content: [{ type: "content", content: { type: "text", text: "1 failed" } }] },
    ]);
    expect(items).toEqual([
      { kind: "tool", id: "t1", title: "Edit src/a.ts", toolKind: "edit", status: "completed", diffs: [{ type: "diff", path: "src/a.ts", oldText: "a", newText: "b" }], text: "", locations: [{ path: "src/a.ts", line: 3 }] },
      { kind: "tool", id: "t2", title: "Run tests", toolKind: "execute", status: "failed", diffs: [], text: "1 failed", locations: [] },
    ]);
  });

  it("replaces the plan in place and ignores updates it does not render", () => {
    const items = fold([
      { sessionUpdate: "plan", entries: [{ content: "Read", priority: "high", status: "in_progress" }] },
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } },
      { sessionUpdate: "plan", entries: [{ content: "Read", priority: "high", status: "completed" }] },
      { sessionUpdate: "available_commands_update", availableCommands: [] },
    ]);
    expect(items).toEqual([
      { kind: "plan", entries: [{ content: "Read", priority: "high", status: "completed" }] },
      { kind: "agent", text: "ok" },
    ]);
  });

  it("reads the latest answer for one-shot helpers", () => {
    const items: Item[] = [
      { kind: "user", text: "q1" },
      { kind: "agent", text: "a1" },
      { kind: "user", text: "q2" },
      { kind: "thought", text: "hmm" },
      { kind: "agent", text: " a2 " },
    ];
    expect(lastAgentText(items)).toBe("a2");
  });

  it("answers permission requests automatically", () => {
    const options = [
      { optionId: "a", name: "Allow", kind: "allow_once" as const },
      { optionId: "r", name: "Reject", kind: "reject_once" as const },
    ];
    expect(autoAnswer(options, true)).toEqual({ outcome: "selected", optionId: "a" });
    expect(autoAnswer(options, false)).toEqual({ outcome: "selected", optionId: "r" });
    expect(autoAnswer([{ optionId: "x", name: "Always", kind: "allow_always" }], false)).toEqual({ outcome: "cancelled" });
  });

  it("recognises sign-in errors", () => {
    expect(isAuthError({ code: -32000, message: "Authentication required" })).toBe(true);
    expect(isAuthError({ code: -32603, message: "Invalid API key · Please run /login" })).toBe(true);
    expect(isAuthError({ code: -32603, message: "boom" })).toBe(false);
    expect(isAuthError(null)).toBe(false);
  });
});

describe("ACP file reads", () => {
  it("slices by 1-based line and count", async () => {
    const text = "a\nb\nc\nd";
    expect(sliceLines(text)).toBe(text);
    expect(sliceLines(text, 2, 2)).toBe("b\nc");
    expect(sliceLines(text, 3)).toBe("c\nd");
    expect(sliceLines(text, null, 1)).toBe("a");
  });
});

describe("cursors to fork at", () => {
  const items: Item[] = [
    { kind: "user", text: "one" },
    { kind: "agent", text: "a", messageId: "m1" },
    { kind: "tool", id: "t1", title: "Read", toolKind: "read", status: "completed", diffs: [], text: "", locations: [] },
    { kind: "user", text: "two" },
  ];
  const fork = { capabilities: { fork: {} } };

  it("go to the message after what the agent last reported", () => {
    const out = placeCursor(items, { ...fork, cursorId: "before:u2", anchor: { type: "tool_call", toolCallId: "t1", position: "after" } }, "s1");
    expect(out[3]).toEqual({ kind: "user", text: "two", cursor: { sessionId: "s1", id: "before:u2" } });
    const byMessage = placeCursor(items, { ...fork, cursorId: "before:u2", anchor: { type: "agent_message", messageId: "m1", position: "after" } }, "s1");
    expect(byMessage[3]).toMatchObject({ cursor: { id: "before:u2" } });
    // One cursor per message.
    expect(placeCursor(out, { ...fork, cursorId: "before:x", anchor: { type: "tool_call", toolCallId: "t1", position: "after" } }, "s1")).toBe(out);
  });

  it("let go of end cursors and ones Gear can't place", () => {
    expect(placeCursor(items, { ...fork, cursorId: "after:e1", anchor: { type: "tool_call", toolCallId: "t1", position: "after" } }, "s1")).toBe(items);
    expect(placeCursor(items, { ...fork, cursorId: "before:u2", anchor: { type: "tool_call", toolCallId: "nope", position: "after" } }, "s1")).toBe(items);
    expect(placeCursor(items, { cursorId: "before:u2", anchor: { type: "tool_call", toolCallId: "t1", position: "after" } }, "s1")).toBe(items);
  });

  it("keep the id of a thought", () => {
    const out = applyUpdate([], { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hm" }, messageId: "th1" } as SessionUpdate);
    expect(out[0]).toEqual({ kind: "thought", text: "hm", messageId: "th1" });
  });
});

describe("questions the agent asks", () => {
  // As Claude Code's adapter sends AskUserQuestion: a choice and its "Other" box per question.
  const schema = {
    type: "object",
    properties: {
      question_0: { type: "string", title: "Color", oneOf: [{ const: "Red", title: "Red", description: "Warm" }, { const: "Blue", title: "Blue", _meta: { "x/y": { preview: "#00f" } } }] },
      question_0_custom: { type: "string", title: "Other", description: "Type your own answer (optional)." },
      question_1: { type: "array", title: "Extras", description: "Which extras?", items: { anyOf: [{ const: "a", title: "A" }, { const: "b", title: "B" }] } },
      count: { type: "integer", title: "How many" },
      legacy: { type: "string", enum: ["x", "y"], enumNames: ["Ex", "Why"] },
    },
    required: ["count"],
  };

  it("read as choices, picks and boxes", () => {
    const f = formFields(schema);
    expect(f.map((x) => `${x.key}:${x.kind}`)).toEqual(["question_0:one", "question_0_custom:text", "question_1:many", "count:number", "legacy:one"]);
    expect(f[0].choices).toEqual([{ value: "Red", label: "Red", description: "Warm" }, { value: "Blue", label: "Blue", preview: "#00f" }]);
    expect(f[4].choices[1]).toEqual({ value: "y", label: "Why" });
    expect(f[3].required).toBe(true);
  });

  it("answer with what was filled in", () => {
    const f = formFields(schema);
    expect(formContent(f, { question_0: "Blue", question_0_custom: "  ", question_1: ["a", "b"], count: "3" })).toEqual({ question_0: "Blue", question_1: ["a", "b"], count: 3 });
    expect(formContent(f, { question_1: [] })).toEqual({});
  });
});

describe("the next message the agent suggests", () => {
  const update = (...texts: string[]) => ({ suggestions: texts.map((text) => ({ prompt: [{ type: "text", text }] })) });
  it("offers the first suggestion's text", () => {
    expect(suggestedPrompt(update("  run the tests ", "commit"))).toBe("run the tests");
    expect(suggestedPrompt({ suggestions: [{ prompt: [{ type: "text", text: "fix " }, { type: "image" }, { type: "text", text: "it" }] }] })).toBe("fix it");
  });
  it("offers nothing for a withdrawn list or a multi-line draft", () => {
    expect(suggestedPrompt(update())).toBe("");
    expect(suggestedPrompt({})).toBe("");
    expect(suggestedPrompt(update("first line\nsecond line"))).toBe("");
  });
});

describe("subagents' steps", () => {
  const call = (toolCallId: string, title: string, toolName: string, parent?: string) =>
    ({ sessionUpdate: "tool_call", toolCallId, title, status: "pending", _meta: { claudeCode: { toolName, ...(parent ? { parentToolUseId: parent } : {}) } } }) as SessionUpdate;
  it("belong to the Task step that started the subagent", () => {
    let items: Item[] = [];
    for (const u of [call("t1", "Task", "Agent"), call("t2", "Task", "Agent"), call("r1", "Read notes.txt", "Read", "t1"), call("g1", "Find *", "Glob", "t2"), call("r2", "Read a.py", "Read", "t1")]) items = applyUpdate(items, u);
    // An update without Claude Code's notes keeps the step where it was.
    items = applyUpdate(items, { sessionUpdate: "tool_call_update", toolCallId: "r1", status: "completed" } as SessionUpdate);
    const steps = subagentSteps(items);
    expect(steps.get("t1")?.map((x) => x.id)).toEqual(["r1", "r2"]);
    expect(steps.get("t2")?.map((x) => x.id)).toEqual(["g1"]);
    expect(items.find((x) => x.kind === "tool" && x.id === "r1")).toMatchObject({ parent: "t1", status: "completed" });
  });
  it("put the handback's report on the Task step, and leave out steps whose Task step isn't there", () => {
    let items: Item[] = [];
    const handback = { ...call("h1", "SubagentHandback", "SubagentHandback", "t1"), rawInput: { message: " notes.txt says hello " } } as SessionUpdate;
    for (const u of [call("t1", "Task", "Agent"), handback, call("x1", "Read b.py", "Read", "gone")]) items = applyUpdate(items, u);
    expect(items.map((x) => (x.kind === "tool" ? x.id : x.kind))).toEqual(["t1", "x1"]);
    // The report stays on the Task step when it ends.
    items = applyUpdate(items, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [{ type: "content", content: { type: "text", text: "delivered as a message" } }] } as SessionUpdate);
    expect(items[0]).toMatchObject({ report: "notes.txt says hello", text: "delivered as a message" });
    expect([...subagentSteps(items).keys()]).toEqual([]);
  });
});

describe("pages to open", () => {
  it("names the MCP server a sign-in is for", () => {
    expect(signInServer("Authenticate with MCP server linear")).toBe("linear");
    expect(signInServer("Authenticate with MCP server Notion Team ")).toBe("Notion Team");
    expect(signInServer("Pay for the thing")).toBeNull();
  });
  it("opens only web pages", () => {
    expect(openablePage("https://mcp.linear.app/authorize?a=1")?.host).toBe("mcp.linear.app");
    expect(openablePage("http://localhost:3000/cb")?.host).toBe("localhost:3000");
    for (const bad of ["file:///C:/Windows/System32/calc.exe", "javascript:alert(1)", "ms-settings:", "not a url", undefined]) expect(openablePage(bad)).toBeNull();
  });
});
