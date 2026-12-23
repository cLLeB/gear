import { expect, it } from "vitest";
import { limitEnds } from "./limitReset";

const now = new Date(2026, 11, 23, 13, 0, 0).getTime();
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const at = (...a: [number, number, number, number]) => new Date(2026, a[0], a[1], a[2], a[3]).getTime();

it("reads clock times", () => {
  expect(limitEnds(`You've hit your limit · resets 3pm (${tz})`, now)).toBe(at(11, 23, 15, 0));
  expect(limitEnds("5-hour limit reached ∙ resets 3:30am", now)).toBe(at(11, 24, 3, 30));
  expect(limitEnds("You've hit your weekly limit · resets Dec 28 at 10am", now)).toBe(at(11, 28, 10, 0));
  expect(limitEnds("You've hit your usage limit. Try again at 5:32 PM.", now)).toBe(at(11, 23, 17, 32));
  expect(limitEnds("Weekly limit reached, resets Fri 9am", now)).toBe(at(11, 25, 9, 0));
  expect(limitEnds("limit reached, resets 3pm (Mars/Olympus)", now)).toBeNull();
});

it("reads how long to wait", () => {
  expect(limitEnds("Rate limit reached for x. Please try again in 1h12m30.5s.", now)).toBe(now + 4_350_500);
  expect(limitEnds("You exceeded your current quota. Please retry in 35.1s.", now)).toBe(now + 35_100);
  expect(limitEnds("usage limit: try again in 3 days 4 hours 5 minutes", now)).toBe(now + ((3 * 24 + 4) * 60 + 5) * 60_000);
  expect(limitEnds("Claude AI usage limit reached|1766500000", now)).toBe(1_766_500_000_000);
});

it("leaves other errors alone", () => {
  expect(limitEnds("The server resets at 3pm", now)).toBeNull();
  expect(limitEnds("Rate limit reached", now)).toBeNull();
  expect(limitEnds("context limit of 200000 exceeded", now)).toBeNull();
});
