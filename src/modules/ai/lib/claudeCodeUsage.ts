// What Claude Code has used on this machine, wherever it was started, from
// the logs it keeps. On a subscription nothing is billed per token: the cost
// is what the same work would have been with an API key.

import { invoke } from "@tauri-apps/api/core";
import { estimateCost, getModelPricing } from "../config";
import { dayKey, type UsageDays, type UsageRow } from "./usage";

export interface HourRow {
  /** `2026-12-23T14`, UTC. */
  hour: string;
  model: string;
  input: number;
  written: number;
  cached: number;
  output: number;
  replies: number;
}

export const DAYS = 92;
export const loadClaudeCodeUsage = () => invoke<HourRow[]>("claude_usage", { days: DAYS });

/** `claude-sonnet-5-6-20261001` is priced and named like `claude-sonnet-5-6`. */
export const plainModel = (m: string) => m.replace(/-20\d{6}$/, "");

export function rowOf(r: HourRow): UsageRow {
  const model = plainModel(r.model);
  const base = estimateCost(model, { inputTokens: r.input + r.written + r.cached, cachedInputTokens: r.cached, outputTokens: r.output });
  // Writing to the prompt cache costs a quarter more than plain input.
  const cost = base === null ? null : base + (r.written * 0.25 * (getModelPricing(model)?.input ?? 0)) / 1_000_000;
  return { input: r.input + r.written + r.cached, output: r.output, cached: r.cached, cost: cost ?? 0, requests: r.replies, ...(cost === null ? { unpriced: true } : {}) };
}

const addTo = (a: UsageRow | undefined, b: UsageRow): UsageRow => (a ? { input: a.input + b.input, output: a.output + b.output, cached: a.cached + b.cached, cost: a.cost + b.cost, requests: a.requests + b.requests, ...(a.unpriced || b.unpriced ? { unpriced: true } : {}) } : b);

/** By the user's own days, in the form Gear AI's usage has. */
export function byDay(rows: readonly HourRow[]): UsageDays {
  const out: UsageDays = {};
  for (const r of rows) {
    const day = dayKey(new Date(`${r.hour}:00:00Z`));
    const model = plainModel(r.model);
    out[day] ??= {};
    out[day][model] = addTo(out[day][model], rowOf(r));
  }
  return out;
}

/** Everything in the last `hours`, whole hours. */
export function recent(rows: readonly HourRow[], hours: number, now = new Date()): UsageRow {
  const from = new Date(now.getTime() - (hours - 1) * 3_600_000).toISOString().slice(0, 13);
  return rows.filter((r) => r.hour >= from).reduce<UsageRow>((a, r) => addTo(a, rowOf(r)), { input: 0, output: 0, cached: 0, cost: 0, requests: 0 });
}
