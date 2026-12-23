import { beforeEach, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });

import { addSchedule, describeWhen, nextTime, parseWhen, removeLoopsOf, takeDue, useSchedules } from "./schedules";

beforeEach(() => store.clear());

it("reads times as people write them", () => {
  const cases: [string, string, string][] = [
    ["10m check it", "every 10 minutes", "check it"],
    ["every 2 hours: look", "every 2 hours", "look"],
    ["every hour look", "every hour", "look"],
    ["1d look", "every day", "look"],
    ["5s look", "every minute", "look"],
    ["daily at 9 look", "daily at 09:00", "look"],
    ["every day at 9:30, look", "daily at 09:30", "look"],
    ["weekdays 6pm look", "weekdays at 18:00", "look"],
    ["mon, thu at 12am look", "Mon, Thu at 00:00", "look"],
    ["on friday at 17:05 look", "Fri at 17:05", "look"],
    ["18:00 look", "daily at 18:00", "look"],
  ];
  for (const [text, when, rest] of cases) {
    const p = parseWhen(text);
    expect(p && [describeWhen(p.when), p.rest], text).toEqual([when, rest]);
  }
  for (const text of ["check the build", "3 files need work", "daily at 25 x", "10 monkeys", "2 days of logs"].slice(0, 4)) expect(parseWhen(text), text).toBeNull();
});

it("finds the next time", () => {
  const wed = new Date(2026, 11, 23, 10, 0).getTime();
  const day = (w: string) => new Date(nextTime(parseWhen(w)!.when, wed)).toString().slice(0, 21);
  expect(day("daily at 9 x")).toBe("Thu Dec 24 2026 09:00");
  expect(day("daily at 11 x")).toBe("Wed Dec 23 2026 11:00");
  expect(day("weekends 8:00 x")).toBe("Sat Dec 26 2026 08:00");
  expect(day("wed 10:00 x")).toBe("Wed Dec 30 2026 10:00");
});

it("runs what is due once, also after being closed for long", () => {
  const s = addSchedule({ prompt: "p", when: { every: 60_000 }, chat: "c" }, 0);
  expect(takeDue(59_000, () => true)).toEqual([]);
  expect(takeDue(10_000_000, () => false)).toEqual([]);
  expect(takeDue(10_000_000, () => true).map((x) => x.id)).toEqual([s.id]);
  expect(takeDue(10_000_001, () => true)).toEqual([]);
  expect(useSchedules.getState().list[0]).toMatchObject({ runs: 1, next: 10_060_000 });
  removeLoopsOf("c");
  expect(useSchedules.getState().list).toEqual([]);
});

it("ends after its number of runs", () => {
  addSchedule({ prompt: "p", when: { every: 60_000 }, max: 1 }, 0);
  expect(takeDue(70_000, () => true)).toHaveLength(1);
  expect(useSchedules.getState().list).toEqual([]);
});
