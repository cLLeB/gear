import { describe, expect, it, vi } from "vitest";

vi.mock("./store", () => ({ useAcpStore: () => null }));
const { currentStep, openPlan } = await import("./PlanStrip");

const plan = (...s: ("pending" | "in_progress" | "completed")[]) => ({ kind: "plan" as const, entries: s.map((status, i) => ({ content: `step ${i + 1}`, priority: "medium" as const, status })) });

describe("the plan kept in view", () => {
  it("is the latest plan, while some of it is left", () => {
    const later = plan("completed", "in_progress", "pending");
    expect(openPlan([plan("pending"), { kind: "user", text: "go" }, later, { kind: "agent", text: "ok" }])).toBe(later.entries);
    expect(openPlan([plan("pending"), plan("completed", "completed")])).toBeNull();
    expect(openPlan([{ kind: "user", text: "go" }])).toBeNull();
  });
  it("names the step in progress, else the next one", () => {
    expect(currentStep(plan("completed", "in_progress", "pending").entries)?.content).toBe("step 2");
    expect(currentStep(plan("completed", "pending", "pending").entries)?.content).toBe("step 2");
    expect(currentStep(plan("completed").entries)).toBeNull();
  });
});
