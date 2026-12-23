import { beforeEach, expect, it } from "vitest";
import { resetCatalogForTests } from "../catalog/store";
import { dayKey, overLimit, recordUsage, setMonthlyLimit, totals, usd, useUsage } from "./usage";

const u = (inputTokens: number, outputTokens: number, cachedInputTokens = 0) => ({ inputTokens, outputTokens, cachedInputTokens });
beforeEach(() => {
  resetCatalogForTests({ fetchedAt: 1, available: {}, catalog: { anthropic: [{ id: "c", name: "C", tools: true, release: "2026-01-01", cost: [2, 10, 0.2] }] } });
  useUsage.setState({ days: {}, limit: null });
});

it("adds up cost by day and model at the price of the moment", () => {
  const d = new Date(2026, 11, 5);
  recordUsage("c", u(1_000_000, 100_000, 500_000), d);
  recordUsage("c", u(0, 100_000), d);
  recordUsage("mystery", u(10, 10), new Date(2026, 11, 6));
  recordUsage("c", u(0, 0), d);
  const t = totals(useUsage.getState().days, "2026-12");
  expect(t.models[0].row.cost).toBeCloseTo(1 + 0.1 + 1 + 1);
  expect(t.models[0].row.requests).toBe(2);
  expect(t.models[1].row.unpriced).toBe(true);
  expect(t.byDay.map((x) => x.day)).toEqual(["2026-12-06", "2026-12-05"]);
  expect(totals(useUsage.getState().days, "2026-11").total.requests).toBe(0);
});

it("stops at the monthly limit and starts again next month", () => {
  setMonthlyLimit(1);
  recordUsage("c", u(0, 90_000), new Date(2026, 11, 5));
  expect(overLimit(new Date(2026, 11, 6))).toBeNull();
  recordUsage("c", u(0, 20_000), new Date(2026, 11, 6));
  expect(overLimit(new Date(2026, 11, 7))?.spent).toBeCloseTo(1.1);
  expect(overLimit(new Date(2027, 0, 1))).toBeNull();
  setMonthlyLimit(0);
  expect(overLimit(new Date(2026, 11, 7))).toBeNull();
  expect(dayKey(new Date(2026, 0, 3))).toBe("2026-01-03");
  expect([usd(0), usd(0.001), usd(1.234)]).toEqual(["$0.00", "<$0.01", "$1.23"]);
});
