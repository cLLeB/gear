// Prompts that send themselves: again and again in one chat (/loop), or at set
// times as a new chat (/schedule). They run while Gear is open; one missed
// while it was closed runs once when it opens again.

import { create } from "zustand";

const KEY = "gear.ai.schedules";
const TICK_MS = 15_000;
const MIN = 60_000;

export type When =
  | { every: number }
  /** Days of the week, Sunday 0; all of them when empty. */
  | { at: string; days: number[] };

export interface Schedule {
  id: string;
  prompt: string;
  when: When;
  next: number;
  on: boolean;
  /** Sends into this chat; otherwise each run is a chat of its own. */
  chat?: string;
  root?: string;
  /** Works in a copy of the project. */
  copy?: boolean;
  last?: number;
  runs: number;
  /** Ends after this many. */
  max?: number;
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const UNITS: Record<string, number> = { s: 1000, m: MIN, h: 60 * MIN, d: 24 * 60 * MIN };

/** Reads "10m …", "every 2 hours …", "daily at 9 …", "weekdays 18:30 …", "mon,thu 9am …" off the front of a text. */
export function parseWhen(text: string): { when: When; rest: string } | null {
  const t = text.trim();
  const every = /^(?:every\s+)?(\d+)\s*(s|sec|secs|seconds?|m|min|mins|minutes?|h|hrs?|hours?|d|days?)\b[,:]?\s*/i.exec(t);
  if (every) return { when: { every: Math.max(MIN, Number(every[1]) * UNITS[every[2][0].toLowerCase()]) }, rest: t.slice(every[0].length) };
  const hourly = /^(?:hourly|every\s+hour)\b[,:]?\s*/i.exec(t);
  if (hourly) return { when: { every: 60 * MIN }, rest: t.slice(hourly[0].length) };
  const at = /^(?:every\s+|on\s+)?(daily|day|weekdays?|weekends?|(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*(?:\s*(?:,|and)\s*(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*)*)?\s*(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b[,:]?\s*/i.exec(t);
  if (!at || (!at[1] && !at[3] && !at[4])) return null;
  let h = Number(at[2]);
  if (at[4]) h = (h % 12) + (at[4].toLowerCase() === "pm" ? 12 : 0);
  const m = Number(at[3] ?? 0);
  if (h > 23 || m > 59) return null;
  const word = (at[1] ?? "daily").toLowerCase();
  const days = word.startsWith("weekday") ? [1, 2, 3, 4, 5] : word.startsWith("weekend") ? [0, 6] : /^(daily|day)$/.test(word) ? [] : DAYS.flatMap((d, i) => (word.split(/\s*(?:,|and)\s*/).some((x) => x.startsWith(d)) ? [i] : []));
  return { when: { at: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`, days }, rest: t.slice(at[0].length) };
}

export function describeWhen(w: When): string {
  if ("every" in w) {
    const [n, unit] = w.every % UNITS.d === 0 ? [w.every / UNITS.d, "day"] : w.every % UNITS.h === 0 ? [w.every / UNITS.h, "hour"] : [Math.round(w.every / MIN), "minute"];
    return n === 1 ? `every ${unit}` : `every ${n} ${unit}s`;
  }
  const days = w.days.join() === "1,2,3,4,5" ? "weekdays" : w.days.join() === "0,6" ? "weekends" : w.days.length ? w.days.map((d) => DAYS[d][0].toUpperCase() + DAYS[d].slice(1)).join(", ") : "daily";
  return `${days} at ${w.at}`;
}

/** The next time after `from`. */
export function nextTime(w: When, from: number): number {
  if ("every" in w) return from + w.every;
  const [h, m] = w.at.split(":").map(Number);
  const d = new Date(from);
  for (let i = 0; i < 8; i++) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h, m).getTime();
    if (t > from && (!w.days.length || w.days.includes(new Date(t).getDay()))) return t;
  }
  return from + UNITS.d;
}

function load(): Schedule[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is Schedule => !!x && typeof x.id === "string" && typeof x.prompt === "string" && typeof x.next === "number" && !!x.when) : [];
  } catch {
    return [];
  }
}

export const useSchedules = create<{ list: Schedule[] }>(() => ({ list: load() }));

/** Another window may have changed the list: always start from what is stored. */
function change(f: (list: Schedule[]) => Schedule[]): void {
  const list = f(load());
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* this session only */
  }
  useSchedules.setState({ list });
}

export function addSchedule(s: Omit<Schedule, "id" | "next" | "runs" | "on">, now = Date.now()): Schedule {
  const made: Schedule = { ...s, id: `t-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`, next: nextTime(s.when, now), runs: 0, on: true };
  change((l) => [...l, made]);
  return made;
}
export const removeSchedule = (id: string) => change((l) => l.filter((s) => s.id !== id));
export const patchSchedule = (id: string, p: Partial<Schedule>) => change((l) => l.map((s) => (s.id === id ? { ...s, ...p } : s)));
/** Loops of a chat that is gone have nowhere to go. */
export const removeLoopsOf = (chat: string) => load().some((s) => s.chat === chat) && change((l) => l.filter((s) => s.chat !== chat));

/** Takes what is due off the list and sets its next time. `ready`: whether a chat can take a message now. */
export function takeDue(now: number, ready: (s: Schedule) => boolean): Schedule[] {
  const due = load().filter((s) => s.on && s.next <= now && ready(s));
  if (!due.length) return [];
  change((l) =>
    l.flatMap((s) => {
      if (!due.some((d) => d.id === s.id)) return [s];
      const runs = s.runs + 1;
      return s.max && runs >= s.max ? [] : [{ ...s, runs, last: now, next: nextTime(s.when, now) }];
    }),
  );
  return due;
}

export async function runSchedule(s: Schedule): Promise<void> {
  const { sendTo, startRun, textParts, titleFrom } = await import("./startRun");
  if (s.chat) return sendTo(s.chat, textParts(s.prompt));
  await startRun({ parts: textParts(s.prompt), title: titleFrom(s.prompt), copy: s.copy, root: s.copy ? undefined : s.root });
}

export function startSchedules(deps: { exists: (chat: string) => boolean; idle: (chat: string) => boolean; ready: () => boolean; here: () => string | null }): () => void {
  const tick = async () => {
    if (!deps.ready() || !load().length) return;
    // Only one window runs each.
    const due = await navigator.locks.request("gear-schedules", () => {
      for (const s of load()) if (s.chat && !deps.exists(s.chat)) removeSchedule(s.id);
      // One that makes a copy needs its project open here.
      return takeDue(Date.now(), (s) => (s.chat ? deps.idle(s.chat) : !s.copy || same(s.root, deps.here())));
    });
    for (const s of due) void runSchedule(s);
  };
  const timer = setInterval(() => void tick(), TICK_MS);
  const other = (e: StorageEvent) => e.key === KEY && useSchedules.setState({ list: load() });
  window.addEventListener("storage", other);
  return () => {
    clearInterval(timer);
    window.removeEventListener("storage", other);
  };
}
const same = (a?: string | null, b?: string | null) => !!a && !!b && a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();
