import { describe, expect, it, vi } from "vitest";
import type { AgentDef } from "./agents";

const host = vi.hoisted(() => ({ started: [] as string[][], envs: [] as unknown[], programs: [] as string[], installed: null as { entry: string; version: string } | null, onStart: (_: string[], __: (m: unknown) => void) => {} }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (m: unknown) => void = () => {};
  },
  invoke: async (cmd: string, a: { program: string; args: string[]; env: unknown; onOutput: { onmessage: (m: unknown) => void } }) => {
    if (cmd === "acp_installed") return host.installed;
    if (cmd !== "acp_start") return;
    host.started.push(a.args);
    host.programs.push(a.program);
    host.envs.push(a.env);
    setTimeout(() => host.onStart(a.args, (m) => a.onOutput.onmessage(m)), 5);
  },
}));
const { AcpClient } = await import("./client");

const def = { id: "claude", name: "Claude Code", launch: { program: "npx", args: ["latest"] }, fallback: ["any"] } as unknown as AgentDef;
const handlers = () => ({ onUpdate: vi.fn(), onPermission: vi.fn(), onElicitation: vi.fn(), readTextFile: vi.fn(), writeTextFile: vi.fn(), onExit: vi.fn() });
const fail = (line: string) => ({ kind: "exit", code: 1, stderr: [line] });

describe("starting an agent", () => {
  it("falls back when npm can't replace the adapter, without reporting an exit", async () => {
    host.started = [];
    host.onStart = (args, out) => out(args[0] === "latest" ? fail("npm error code EPERM") : { kind: "message", line: JSON.stringify({ id: 2, result: { protocolVersion: 1, _meta: { steering: { supported: true } } } }) });
    const h = handlers();
    const c = new AcpClient(def, h);
    expect(await c.start(null)).toMatchObject({ protocolVersion: 1 });
    expect(host.started).toEqual([["latest"], ["any"]]);
    expect(h.onExit).not.toHaveBeenCalled();
    expect([c.alive, c.canSteer]).toEqual([true, true]);
  });
  it("doesn't for other failures, and says why when both fail", async () => {
    host.started = [];
    host.onStart = (_, out) => out(fail("boom"));
    await expect(new AcpClient(def, handlers()).start(null)).rejects.toThrow("boom");
    expect(host.started).toHaveLength(1);
    host.onStart = (args, out) => out(fail(`npm error ${args[0]}`));
    await expect(new AcpClient(def, handlers()).start(null)).rejects.toThrow("npm error any");
  });
});

describe("starting an adapter npx downloaded before", () => {
  const withAdapter = { ...def, adapter: "@s/pkg" } as AgentDef;
  const ok = (id: number) => ({ kind: "message", line: JSON.stringify({ id, result: { protocolVersion: 1 } }) });
  it("runs it with node, skipping npx, with the agent's own settings", async () => {
    Object.assign(host, { started: [], programs: [], envs: [], installed: { entry: "C:/cache/pkg/dist/index.js", version: "1.0.0" } });
    host.onStart = (_, out) => out(ok(1));
    expect(await new AcpClient({ ...withAdapter, env: { A: "1" } }, handlers()).start(null)).toMatchObject({ protocolVersion: 1 });
    expect([host.programs, host.started, host.envs]).toEqual([["node"], [["C:/cache/pkg/dist/index.js"]], [{ A: "1" }]]);
  });
  it("goes through npx when that copy won't start", async () => {
    Object.assign(host, { started: [], programs: [], installed: { entry: "C:/cache/pkg/dist/index.js", version: "1.0.0" } });
    host.onStart = (args, out) => out(args[0] === "latest" ? ok(2) : fail("Cannot find module"));
    const h = handlers();
    expect(await new AcpClient(withAdapter, h).start(null)).toMatchObject({ protocolVersion: 1 });
    expect(host.programs).toEqual(["node", "npx"]);
    expect(h.onExit).not.toHaveBeenCalled();
  });
});
