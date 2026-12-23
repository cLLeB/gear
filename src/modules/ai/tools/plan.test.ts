import { beforeEach, expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
const { usePermissions, setActiveMode } = await import("../lib/permissions");
const { answerAsk, useAskStore } = await import("../store/askStore");
const { usePlanStore } = await import("../store/planStore");
const { buildPlanTools } = await import("./plan");

const { present_plan } = buildPlanTools({ getSessionId: () => "s" } as never);
const show = (id: string) => present_plan.execute!({ title: "T", plan: "do a" }, { toolCallId: id, messages: [] } as never) as unknown as Promise<Record<string, unknown>>;

beforeEach(() => setActiveMode("plan"));

it("leaves plan mode once approved, with the user's version of the plan", async () => {
  const r = show("1");
  expect(useAskStore.getState().pending[0].sessionId).toBe("s");
  answerAsk("1", { decision: "build-freely", plan: "do b", note: "" });
  expect(await r).toMatchObject({ approved: true, plan: "do b" });
  expect(usePlanStore.getState().active).toBe(false);
  expect(usePermissions.getState().mode).toBe("edits");
});

it("stays in plan mode when changes are asked", async () => {
  const r = show("2");
  answerAsk("2", { decision: "change", plan: "do a", note: "smaller" });
  expect(await r).toMatchObject({ approved: false, feedback: "smaller" });
  expect(usePlanStore.getState().active).toBe(true);
});

it("doesn't repeat an unchanged plan", async () => {
  const r = show("3");
  answerAsk("3", { decision: "build", plan: "do a", note: "" });
  expect(await r).not.toHaveProperty("plan");
});
