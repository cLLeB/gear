import { expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
const { applyProfile, readOnlyTools } = await import("./agentProfile");
const { usePermissions } = await import("./permissions");
const { usePlanStore } = await import("../store/planStore");

it("keeps only tools that look", () => {
  const all = Object.fromEntries(["read_file", "edit", "bash_run", "delete_path", "mcp__db__query", "run_subagent", "terminal_send", "browser_act", "grep"].map((n) => [n, {} as never]));
  expect(Object.keys(readOnlyTools(all))).toEqual(["read_file", "grep"]);
});

it("brings its permissions along", async () => {
  const agent = { id: "a", name: "A", description: "", instructions: "x", icon: "spark", builtIn: false } as const;
  usePermissions.getState().setMode("auto");
  await applyProfile(agent);
  expect(usePermissions.getState().mode).toBe("auto");
  await applyProfile({ ...agent, mode: "ask" });
  expect(usePermissions.getState().mode).toBe("ask");
  await applyProfile({ ...agent, mode: "plan" });
  expect(usePlanStore.getState().active).toBe(true);
});
