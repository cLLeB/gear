// How the agent's settings and usage read in the chat: shared by the
// composer's pickers, its usage meter and /status.

import { type AgentUsage, choicesOf, type ConfigOption, type QuotaMeter } from "./protocol";

/** What the trigger says: the model's name, the effort level unless it's the default. */
export function settingLabel(o: ConfigOption): string {
  if (o.type === "boolean") return o.name;
  const current = choicesOf(o).find((c) => c.value === o.currentValue);
  const name = current?.name.replace(/\s*\(recommended\)$/i, "") ?? String(o.currentValue);
  if (o.id === "model" || o.category === "model") return name === "Default" && current?.description ? current.description : name;
  return current?.value === "default" ? o.name : name;
}

/** 33070 → "33k", 1000000 → "1M". */
export function tokens(n: number): string {
  if (n >= 999_500) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

export function usedPercent(u: AgentUsage): number {
  return u.size > 0 ? Math.min(100, Math.round((u.used / u.size) * 100)) : 0;
}

/** "resets 01:50" today or tomorrow, "resets Sun 22:00" further off. */
export function resetsIn(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return at.getTime() - now.getTime() < 24 * 3600_000 ? `resets ${time}` : `resets ${at.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

export interface StatusFacts {
  agent: string;
  version?: string | null;
  account: string | null;
  options: ConfigOption[];
  mode: string | null;
  folder: string | null;
  sessionId: string | null;
  usage: AgentUsage | null;
  quota: QuotaMeter[];
}

/** What /status shows: everything Gear knows about the agent's session. */
export function statusRows(f: StatusFacts, now = new Date()): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [{ label: "Agent", value: f.version ? `${f.agent} ${f.version}` : f.agent }];
  if (f.account) rows.push({ label: "Account", value: f.account });
  for (const o of f.options.filter((x) => x.id !== "mode")) {
    const value = o.type === "boolean" ? (o.currentValue === true ? "on" : "off") : settingLabel(o) === o.name ? "Default" : settingLabel(o);
    rows.push({ label: o.name, value });
  }
  if (f.mode) rows.push({ label: "Mode", value: f.mode });
  if (f.folder) rows.push({ label: "Folder", value: f.folder });
  rows.push({ label: "Session", value: f.sessionId ?? "Starts with your next message" });
  if (f.usage) {
    rows.push({ label: "Context", value: `${tokens(f.usage.used)} of ${tokens(f.usage.size)} tokens (${usedPercent(f.usage)}%)` });
    if (f.usage.cost && f.usage.cost.amount > 0) rows.push({ label: "Session cost", value: `${f.usage.cost.currency === "USD" ? "$" : `${f.usage.cost.currency} `}${f.usage.cost.amount.toFixed(f.usage.cost.amount < 0.01 ? 4 : 2)} at API prices` });
  }
  for (const m of f.quota) rows.push({ label: m.label, value: `${Math.round(m.usedPercent)}% used${m.resetsAt ? `, ${resetsIn(m.resetsAt, now)}` : ""}` });
  return rows;
}
