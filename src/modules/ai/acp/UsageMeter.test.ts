import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), Channel: class {} }));

import { quotaMeters } from "./protocol";
import { resetsIn, statusRows, tokens, usedPercent } from "./describe";

describe("usage meter", () => {
  it("writes token counts short", () => {
    expect(tokens(812)).toBe("812");
    expect(tokens(33070)).toBe("33k");
    expect(tokens(1_000_000)).toBe("1M");
    expect(tokens(1_250_000)).toBe("1.3M");
    expect(usedPercent({ used: 33070, size: 1_000_000 })).toBe(3);
    expect(usedPercent({ used: 5, size: 0 })).toBe(0);
  });

  it("reads Claude's plan limits from the quota notification", () => {
    const params = {
      pools: [
        { poolId: "plan", meters: [{ meterId: "five_hour", label: "5-hour limit", usedPercent: 9, resetsAt: "2026-12-30T00:50:00.000Z" }, { label: "Weekly limit", usedPercent: 1 }] },
        { poolId: "extra_usage", state: "unavailable", meters: [] },
      ],
    };
    expect(quotaMeters(params)).toEqual([
      { label: "5-hour limit", usedPercent: 9, resetsAt: "2026-12-30T00:50:00.000Z" },
      { label: "Weekly limit", usedPercent: 1, resetsAt: null },
    ]);
    expect(quotaMeters(null)).toEqual([]);
  });

  it("says when a limit resets", () => {
    const now = new Date("2026-12-29T20:00:00Z");
    expect(resetsIn("2026-12-30T00:50:00Z", now)).toMatch(/^resets \d/);
    expect(resetsIn("2027-01-03T22:00:00Z", now)).toMatch(/^resets \D+ \d/);
    expect(resetsIn(null, now)).toBe("");
  });
});

describe("/status", () => {
  it("lists the session's settings, context and limits", () => {
    const rows = statusRows({
      agent: "Claude Code",
      version: "0.120.1",
      account: "Claude Pro · me@example.com",
      options: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "haiku", options: [{ value: "haiku", name: "Haiku 5.5" }] }],
      mode: "Auto",
      folder: "C:/proj",
      sessionId: "abc",
      usage: { used: 33070, size: 1_000_000, cost: { amount: 0.0047, currency: "USD" } },
      quota: [{ label: "Weekly limit", usedPercent: 1.4 }],
    });
    expect(rows).toEqual([
      { label: "Agent", value: "Claude Code 0.120.1" },
      { label: "Account", value: "Claude Pro · me@example.com" },
      { label: "Model", value: "Haiku 5.5" },
      { label: "Mode", value: "Auto" },
      { label: "Folder", value: "C:/proj" },
      { label: "Session", value: "abc" },
      { label: "Context", value: "33k of 1M tokens (3%)" },
      { label: "Session cost", value: "$0.0047 at API prices" },
      { label: "Weekly limit", value: "1% used" },
    ]);
  });
});
