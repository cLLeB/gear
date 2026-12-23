// When a plan's limit or a provider's rate limit stops a chat, the message
// usually says when it ends. The user can have the chat go on by itself then.

import { create } from "zustand";

const MIN = 60_000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The time a limit ends, read from the message; null when it is no limit or doesn't say. */
export function limitEnds(message: string, now = Date.now()): number | null {
  if (!/\blimit|too many requests|quota|overloaded|\b429\b/i.test(message)) return null;
  const stamp = /limit[^|]*\|(\d{10})(\d{3})?\b/i.exec(message);
  if (stamp) return Number(stamp[1]) * 1000;
  const wait = /(?:again|retry|resets?|reset)\s+(?:in|after)\s+((?:\d+(?:\.\d+)?\s*(?:milliseconds?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)[\s,]*(?:and\s+)?)+)/i.exec(message);
  if (wait) {
    let ms = 0;
    for (const [, n, unit] of wait[1].matchAll(/(\d+(?:\.\d+)?)\s*(ms|milli|s|m|h|d)/gi)) {
      const u = unit.toLowerCase();
      ms += Number(n) * (u === "ms" || u === "milli" ? 1 : u === "s" ? 1000 : u === "m" ? MIN : u === "h" ? 60 * MIN : 24 * 60 * MIN);
    }
    return ms > 0 ? now + Math.ceil(ms) : null;
  }
  const at = /(?:resets?(?:\s+(?:at|on))?|try again (?:at|on)|available (?:at|on))\s+(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*,?\s+(?:at\s+)?|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+\d{4})?,?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b(?:\s*\(([\w/+-]+)\))?/i.exec(message);
  if (!at || (!at[5] && !at[6])) return null;
  // Written for this computer's time zone; for another one it would be a guess.
  if (at[7]?.includes("/") && at[7] !== here()) return null;
  let h = Number(at[4]);
  if (at[6]) h = (h % 12) + (at[6].toLowerCase() === "pm" ? 12 : 0);
  if (h > 23) return null;
  const d = new Date(now);
  d.setHours(h, Number(at[5] ?? 0), 0, 0);
  if (at[2]) {
    d.setMonth(MONTHS.indexOf(at[2].toLowerCase()), Number(at[3]));
    if (d.getTime() < now - 24 * 60 * MIN) d.setFullYear(d.getFullYear() + 1);
  } else if (at[1]) d.setDate(d.getDate() + ((DAYS.indexOf(at[1].toLowerCase()) - d.getDay() + 7) % 7 || (d.getTime() <= now ? 7 : 0)));
  else if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime() > now ? d.getTime() : null;
}

export const GO_ON = "Go on from where you stopped. Don't recap.";

/** An agent's chat waiting for its plan's limit to end; Gear's own chats use the schedules. */
export const useLimitWait = create<{ at: number | null }>(() => ({ at: null }));
let timer: ReturnType<typeof setInterval> | undefined;
export function waitThen(at: number | null, go?: () => void): void {
  clearInterval(timer);
  useLimitWait.setState({ at });
  if (at === null) return;
  // Checked now and then, as one long timer stands still while the computer sleeps.
  timer = setInterval(() => {
    if (Date.now() < at) return;
    waitThen(null);
    go?.();
  }, 5_000);
}
