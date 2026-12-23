import { describe, expect, it, vi } from "vitest";
import { byDay, type HourRow, plainModel, recent, rowOf } from "./claudeCodeUsage";
import { dayKey } from "./usage";

vi.mock("../config", () => ({
  getModel: (id: string) => ({ label: id }),
  getModelPricing: (id: string) => (id === "claude-x-5" ? { input: 4, output: 20, cacheRead: 0.4 } : null),
  estimateCost: (id: string, u: { inputTokens: number; outputTokens: number; cachedInputTokens: number }) => (id === "claude-x-5" ? ((u.inputTokens - u.cachedInputTokens) * 4 + u.cachedInputTokens * 0.4 + u.outputTokens * 20) / 1e6 : null),
}));

const row = (hour: string, x: Partial<HourRow> = {}): HourRow => ({ hour, model: "claude-x-5", input: 0, written: 0, cached: 0, output: 0, replies: 1, ...x });

describe("Claude Code usage", () => {
  it("prices plain input, cache writes, cache reads and output", () => {
    expect(rowOf(row("2026-12-23T10", { input: 1e6, written: 1e6, cached: 1e6, output: 1e6 })).cost).toBeCloseTo(4 + 5 + 0.4 + 20);
    expect(rowOf(row("2026-12-23T10", { model: "other", output: 5 })).unpriced).toBe(true);
    expect(plainModel("claude-x-5-20261001")).toBe("claude-x-5");
  });
  it("adds up by local day and by recent hours", () => {
    const rows = [row("2026-12-23T08"), row("2026-12-23T12", { model: "claude-x-5-20261001" }), row("2026-12-23T13")];
    const days = byDay(rows);
    expect(Object.values(days).flatMap((d) => Object.values(d)).reduce((n, r) => n + r.requests, 0)).toBe(3);
    expect(days[dayKey(new Date("2026-12-23T12:00:00Z"))]["claude-x-5"].requests).toBeGreaterThan(1);
    expect(recent(rows, 5, new Date("2026-12-23T13:30:00Z")).requests).toBe(2);
  });
});
