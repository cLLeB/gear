import type { ToolSet } from "ai";
import { expect, it, vi } from "vitest";

vi.mock("../lib/agent", () => ({ buildConfiguredLanguageModel: vi.fn() }));
vi.mock("../lib/guard", () => ({ guardTools: (t: unknown) => t }));
vi.mock("../lib/hooks", () => ({ loadAgentSettings: vi.fn(), runHooks: vi.fn() }));
vi.mock("../lib/localConfig", () => ({ localModelConfig: vi.fn() }));
vi.mock("../lib/usage", () => ({ recordUsage: vi.fn() }));
vi.mock("../mcp/manager", () => ({ mcpTools: vi.fn() }));
vi.mock("../tools/fs", () => ({ buildFsTools: vi.fn() }));
vi.mock("../tools/search", () => ({ buildSearchTools: vi.fn() }));
vi.mock("../tools/skill", () => ({ buildSkillTools: vi.fn() }));
vi.mock("../tools/web", () => ({ buildWebFetchTool: vi.fn(), buildWebSearchTool: vi.fn() }));

import { useApprovalStore } from "../store/approvalStore";
import { customSubagent } from "./custom";
import { SUBAGENTS } from "./registry";
import { askInside, isWorker } from "./runSubagent";

const agent = (tools: string[]) => customSubagent({ name: "x", description: "d", prompt: "p", tools } as unknown as Parameters<typeof customSubagent>[0]);

it("gives an agent file the tools it names, all of them when it names none", () => {
  expect(agent([]).tools).toEqual(["*"]);
  expect(agent(["Read", "Bash(npm:*)", "mcp__git__*"]).tools).toEqual(expect.arrayContaining(["read_file", "bash_run", "mcp__git__*"]));
  expect(agent(["Read"]).tools).not.toContain("edit");
  expect(isWorker(agent(["Read", "Grep"]))).toBe(false);
  expect(isWorker(agent(["Edit"]))).toBe(true);
  expect(isWorker(SUBAGENTS.worker)).toBe(true);
  expect(isWorker(SUBAGENTS.explore)).toBe(false);
});

it("a helper's call waits for the user's answer", async () => {
  const run = vi.fn(async () => ({ ok: true }));
  const tools = askInside({ bash_run: { execute: run, needsApproval: async (i: { command: string }) => i.command !== "ls" } } as unknown as ToolSet, "Worker", "s");
  const call = (command: string, id: string, abortSignal?: AbortSignal) => (tools.bash_run.execute as (i: unknown, o: unknown) => Promise<unknown>)({ command }, { toolCallId: id, abortSignal });
  expect(await call("ls", "1")).toEqual({ ok: true });

  const yes = call("make", "2");
  await vi.waitFor(() => expect(useApprovalStore.getState().pending).toHaveLength(1));
  expect(useApprovalStore.getState().pending[0]).toMatchObject({ by: "Worker", sessionId: "s", tool: "bash_run" });
  useApprovalStore.getState().pending[0].resolve(true);
  expect(await yes).toEqual({ ok: true });

  const stop = new AbortController();
  const no = call("rm x", "3", stop.signal);
  await vi.waitFor(() => expect(useApprovalStore.getState().pending).toHaveLength(1));
  stop.abort();
  expect(await no).toHaveProperty("error");
  expect(useApprovalStore.getState().pending).toEqual([]);
  expect(run).toHaveBeenCalledTimes(2);
});
