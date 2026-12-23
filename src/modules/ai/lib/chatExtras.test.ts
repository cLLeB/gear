import { expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.mock("../store/chatStore", () => ({ getOrCreateChat: vi.fn(), useChatStore: { getState: () => ({}) } }));
vi.mock("./oneShot", () => ({ askSmall: vi.fn() }));
const { cleanSuggestion, cleanTitle } = await import("./chatExtras");
const { isSimple } = await import("./autoModel");
const { smallModelFor } = await import("./smallModel");

it("tidies what the model answers", () => {
  expect(cleanTitle('Title: "Fix the login redirect."')).toBe("Fix the login redirect");
  expect(cleanTitle("<think>hm</think>\n**Rust build cache**")).toBe("Rust build cache");
  expect(cleanTitle("-")).toBe("");
  expect(cleanSuggestion('User: "run the tests"')).toBe("run the tests");
  expect(cleanSuggestion("-")).toBe("");
  expect(cleanSuggestion("(no suggestion)")).toBe("");
});

it("tells simple questions from work", () => {
  for (const q of ["what does the retry option do?", "how do I exit vim", "explain this regex: ^a+$", "Which Node version is this?"]) expect(isSimple(q), q).toBe(true);
  for (const q of ["fix the failing test", "how would you refactor the store and add caching?", "why does this crash?\n```\nstack\n```", "add a dark mode", "design an API for this", "x".repeat(500)]) expect(isSimple(q), q).toBe(false);
});

it("finds the cheap model of the same provider", () => {
  const m = (id: string, price: number, score: number) => ({ id, provider: "openai", label: id, hint: "", description: "", release: "2026-01-01", pricing: { input: price, output: price * 4 }, capabilities: { intelligence: 6 - score, speed: score, cost: score } }) as never;
  expect(smallModelFor("no-such-model", [m("mini", 0.1, 5)]).id).toBe("no-such-model");
});
