// What Gear AI has used, by day and model, priced when it happens, and the
// monthly limit the user can set. Subscription agents aren't counted: they
// don't bill per token.

import { create } from "zustand";
import { estimateCost, getModel } from "../config";
import type { AgentUsage } from "./agent";

export interface UsageRow {
  input: number;
  output: number;
  cached: number;
  cost: number;
  requests: number;
  /** Some of it had no known price. */
  unpriced?: boolean;
}
/** day (YYYY-MM-DD, local) → model id → totals */
export type UsageDays = Record<string, Record<string, UsageRow>>;

const KEY = "gear.ai.usage";
const LIMIT_KEY = "gear.ai.monthlyLimit";
const KEEP_DAYS = 400;

function load(): UsageDays {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as UsageDays) : {};
  } catch {
    return {};
  }
}
function loadLimit(): number | null {
  try {
    const n = Number(localStorage.getItem(LIMIT_KEY));
    return n > 0 ? n : null;
  } catch {
    return null;
  }
}

export const useUsage = create<{ days: UsageDays; limit: number | null }>(() => ({ days: load(), limit: loadLimit() }));

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function recordUsage(modelId: string, u: AgentUsage, now = new Date()): void {
  if (!u.inputTokens && !u.outputTokens) return;
  const cost = estimateCost(modelId, u);
  const day = dayKey(now);
  const days = { ...useUsage.getState().days };
  const row = days[day]?.[modelId] ?? { input: 0, output: 0, cached: 0, cost: 0, requests: 0 };
  days[day] = {
    ...days[day],
    [modelId]: { input: row.input + u.inputTokens, output: row.output + u.outputTokens, cached: row.cached + u.cachedInputTokens, cost: row.cost + (cost ?? 0), requests: row.requests + 1, ...(cost === null || row.unpriced ? { unpriced: true } : {}) },
  };
  const old = Object.keys(days).sort().slice(0, -KEEP_DAYS);
  for (const d of old) delete days[d];
  useUsage.setState({ days });
  try {
    localStorage.setItem(KEY, JSON.stringify(days));
  } catch {
    /* counted for this session only */
  }
}

export function setMonthlyLimit(usd: number | null): void {
  const limit = usd && usd > 0 ? usd : null;
  useUsage.setState({ limit });
  try {
    if (limit) localStorage.setItem(LIMIT_KEY, String(limit));
    else localStorage.removeItem(LIMIT_KEY);
  } catch {
    /* this session only */
  }
}

const add = (a: UsageRow | undefined, b: UsageRow): UsageRow =>
  a ? { input: a.input + b.input, output: a.output + b.output, cached: a.cached + b.cached, cost: a.cost + b.cost, requests: a.requests + b.requests, ...(a.unpriced || b.unpriced ? { unpriced: true } : {}) } : { ...b };

/** Totals for days starting with `prefix` ("2026-12" for a month), by model, costliest first. */
export function totals(days: UsageDays, prefix: string): { total: UsageRow; models: { id: string; label: string; row: UsageRow }[]; byDay: { day: string; row: UsageRow }[] } {
  let total: UsageRow | undefined;
  const models = new Map<string, UsageRow>();
  const byDay: { day: string; row: UsageRow }[] = [];
  for (const day of Object.keys(days).filter((d) => d.startsWith(prefix)).sort().reverse()) {
    let sum: UsageRow | undefined;
    for (const [id, row] of Object.entries(days[day])) {
      total = add(total, row);
      sum = add(sum, row);
      models.set(id, add(models.get(id), row));
    }
    if (sum) byDay.push({ day, row: sum });
  }
  return {
    total: total ?? { input: 0, output: 0, cached: 0, cost: 0, requests: 0 },
    models: [...models].map(([id, row]) => ({ id, label: getModel(id).label, row })).sort((a, b) => b.row.cost - a.row.cost || b.row.requests - a.row.requests),
    byDay,
  };
}

/** Spent and allowed this month when the limit is reached; null while there is room. */
export function overLimit(now = new Date()): { spent: number; limit: number } | null {
  const { days, limit } = useUsage.getState();
  if (!limit) return null;
  const spent = totals(days, dayKey(now).slice(0, 7)).total.cost;
  return spent >= limit ? { spent, limit } : null;
}

export const usd = (n: number) => (n > 0 && n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`);
