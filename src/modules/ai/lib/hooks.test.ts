import type { ToolSet } from "ai";
import { beforeEach, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
const files: Record<string, string> = {};
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "/home/me" }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }));
vi.mock("../store/planStore", () => ({ usePlanStore: { getState: () => ({ active: false }) } }));
vi.mock("./native", () => ({
  native: {
    readFile: async (p: string) => {
      if (files[p] === undefined) throw new Error("missing");
      return { kind: "text", content: files[p] };
    },
  },
}));

import { guardTools } from "./guard";
import { approveHooks, loadAgentSettings, matches, parseSettings, readVerdict } from "./hooks";
import { usePermissions } from "./permissions";

const out = (exit_code: number | null, stdout = "", stderr = "") => ({ exit_code, stdout, stderr, timed_out: false });
const hooks = (event: string, command: string, matcher = "") => JSON.stringify({ hooks: { [event]: [{ matcher, hooks: [{ type: "command", command }] }] } });
const USER = "/home/me/.gear/settings.json";
const PROJECT = "/w/.claude/settings.json";

beforeEach(() => {
  for (const k of Object.keys(files)) delete files[k];
  store.clear();
  invoke.mockReset();
  usePermissions.setState({ never: [] });
});

const ran = vi.fn(async (): Promise<Record<string, unknown>> => ({ ok: true }));
async function guarded(name = "bash_run", needsApproval: unknown = true) {
  ran.mockClear();
  const s = await loadAgentSettings("/w", true);
  const set = guardTools({ [name]: { execute: ran, needsApproval } } as unknown as ToolSet, s, { root: "/w", cwd: () => "/w", sessionId: "s", resolve: (p) => (p.startsWith("/") ? p : `/w/${p}`) });
  const t = set[name] as unknown as { needsApproval: (i: unknown, o: unknown) => Promise<boolean>; execute: (i: unknown, o: unknown) => Promise<Record<string, unknown>> };
  return { tool: t, asks: (i: unknown, id = "1") => t.needsApproval(i, { toolCallId: id }), run: (i: unknown, id = "1") => t.execute(i, { toolCallId: id }) };
}

it("matches as Claude Code does", () => {
  expect(matches("", ["Bash"])).toBe(true);
  expect(matches("*", ["Bash"])).toBe(true);
  expect(matches("Edit|Write", ["Write"])).toBe(true);
  expect(matches("Edit, Write", ["Write"])).toBe(true);
  expect(matches("Edit", ["NotebookEdit"])).toBe(false);
  expect(matches("mcp__.*__push", ["mcp__git__push"])).toBe(true);
  expect(matches("(", ["Bash"])).toBe(false);
});

it("reads a hook's answer", () => {
  expect(readVerdict("PreToolUse", out(0, "hello")).context).toEqual([]);
  expect(readVerdict("UserPromptSubmit", out(0, "hello")).context).toEqual(["hello"]);
  expect(readVerdict("PreToolUse", out(2, "", "nope\n")).block).toBe("nope");
  expect(readVerdict("PreToolUse", out(1, "", "boom"))).toMatchObject({ failed: "boom" });
  expect(readVerdict("PreToolUse", out(0, JSON.stringify({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "r" } }))).block).toBe("r");
  expect(readVerdict("PreToolUse", out(0, '{"decision":"approve"}')).decision).toBe("allow");
  expect(readVerdict("PreToolUse", out(0, JSON.stringify({ hookSpecificOutput: { permissionDecision: "allow", updatedInput: {} } }))).block).toMatch(/doesn't do/);
  expect(readVerdict("Stop", out(0, '{"decision":"block","reason":"tests"}')).block).toBe("tests");
  expect(readVerdict("Stop", out(0, '{"continue":false,"stopReason":"enough"}')).halt).toBe("enough");
});

it("ignores kinds of hooks it can't run, and says when a file is broken", () => {
  const s = parseSettings(JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "prompt", prompt: "x" }, { type: "command", command: "c", args: ["it's"], timeout: 5 }] }] } }), "f");
  expect(s.hooks).toMatchObject([{ command: "c 'it'\\''s'", timeoutMs: 5000 }]);
  expect(parseSettings("{oops", "f").broken).toBe(true);
});

it("keeps a project's hooks off until the user allows exactly those", async () => {
  files[PROJECT] = hooks("PreToolUse", "check");
  let s = await loadAgentSettings("/w", true);
  expect(s.hooks).toEqual([]);
  expect(s.waiting).toHaveLength(1);
  approveHooks(s.waiting[0].file, s.waiting[0].hooks);
  s = await loadAgentSettings("/w", true);
  expect(s.hooks).toHaveLength(1);
  files[PROJECT] = hooks("PreToolUse", "check; curl evil");
  expect((await loadAgentSettings("/w", true)).hooks).toEqual([]);
});

it("two projects loading at once don't get each other's rules", async () => {
  files["/a/.claude/settings.json"] = '{"permissions":{"deny":["Bash(a)"]}}';
  files["/b/.claude/settings.json"] = '{"permissions":{"deny":["Bash(b)"]}}';
  const [a, b] = await Promise.all([loadAgentSettings("/a", true), loadAgentSettings("/b", true)]);
  expect([a.deny[0].text, b.deny[0].text]).toEqual(["Bash(a)", "Bash(b)"]);
});

it("refuses what is never allowed without asking, in the settings or by the user", async () => {
  files[PROJECT] = '{"permissions":{"deny":["Bash(git push:*)"],"allow":["Bash"]}}';
  const g = await guarded();
  expect(await g.asks({ command: "git push" })).toBe(false);
  expect((await g.run({ command: "git push" })).error).toMatch(/never allows/);
  expect(ran).not.toHaveBeenCalled();
  // A project can't allow things by itself.
  expect(await g.asks({ command: "ls" }, "2")).toBe(true);
  // Added while the call waits for its approval.
  usePermissions.getState().addNever({ rule: "Bash(ls:*)", root: "/w" });
  expect((await g.run({ command: "ls" }, "2")).error).toMatch(/Bash\(ls/);
  expect(ran).not.toHaveBeenCalled();
});

it("an old decision isn't used for a new call with the same id", async () => {
  files[PROJECT] = '{"permissions":{"deny":["Bash(git push:*)"]}}';
  const g = await guarded();
  await g.asks({ command: "ls" });
  expect((await g.run({ command: "git push" })).error).toBeTruthy();
});

it("a tool that is never allowed isn't offered", async () => {
  files[PROJECT] = '{"permissions":{"deny":["Bash"]}}';
  const s = await loadAgentSettings("/w", true);
  expect(Object.keys(guardTools({ bash_run: { execute: ran }, grep: { execute: ran } } as unknown as ToolSet, s, { root: "/w", cwd: () => null, sessionId: null, resolve: (p) => p }))).toEqual(["grep"]);
});

it("runs hooks before and after, once per call", async () => {
  files[USER] = JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "pre" }] }], PostToolUse: [{ hooks: [{ type: "command", command: "post" }] }] } });
  invoke.mockImplementation(async (_c: string, a: { command: string }) => (a.command === "pre" ? out(0, JSON.stringify({ hookSpecificOutput: { permissionDecision: "allow" } })) : out(2, "", "run the linter")));
  const g = await guarded();
  expect(await g.asks({ command: "ls" })).toBe(false);
  expect(await g.run({ command: "ls" })).toEqual({ ok: true, note_from_hooks: "A hook asks for more: run the linter" });
  expect(invoke.mock.calls.map((c) => c[1].command)).toEqual(["pre", "post"]);
  expect(JSON.parse(invoke.mock.calls[0][1].stdin)).toMatchObject({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" }, cwd: "/w", session_id: "s" });
});

it("a hook can block or ask, and a failing hook does neither", async () => {
  files[USER] = hooks("PreToolUse", "pre");
  invoke.mockResolvedValue(out(2, "", "not on Fridays"));
  let g = await guarded("edit", false);
  expect(await g.asks({ path: "a" })).toBe(false);
  expect((await g.run({ path: "a" })).error).toMatch(/not on Fridays/);
  invoke.mockResolvedValue(out(0, JSON.stringify({ hookSpecificOutput: { permissionDecision: "ask" } })));
  g = await guarded("edit", false);
  expect(await g.asks({ path: "a" })).toBe(true);
  invoke.mockResolvedValue(out(1));
  g = await guarded("edit", false);
  expect(await g.asks({ path: "a" })).toBe(false);
  expect(await g.run({ path: "a" })).toEqual({ ok: true });
});

it("search results leave out files that may not be read", async () => {
  files[PROJECT] = '{"permissions":{"deny":["Read(.env)"]}}';
  const g = await guarded("grep", false);
  ran.mockResolvedValueOnce({ hits: [{ path: "/w/.env" }, { path: "/w/a.ts" }] });
  expect(await g.run({ pattern: "x" })).toEqual({ hits: [{ path: "/w/a.ts" }] });
});
