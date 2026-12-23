import { beforeEach, expect, it } from "vitest";
import { isRecalling, recallPrompt, rememberPrompt, resetPromptHistoryForTests } from "./promptHistory";

beforeEach(() => resetPromptHistoryForTests(["one", "two"]));

it("walks back and forth and returns to what was being written", () => {
  expect(recallPrompt(1, "dra")).toBeNull();
  expect(recallPrompt(-1, "dra")).toBe("two");
  expect(recallPrompt(-1, "two")).toBe("one");
  expect(recallPrompt(-1, "one")).toBeNull();
  expect(recallPrompt(1, "one")).toBe("two");
  expect(recallPrompt(1, "two")).toBe("dra");
  expect(isRecalling()).toBe(false);
});

it("treats an edited recall as a new draft", () => {
  expect(recallPrompt(-1, "")).toBe("two");
  expect(recallPrompt(-1, "two!")).toBe("two");
  expect(recallPrompt(1, "two")).toBe("two!");
});

it("keeps one copy of a repeated message, newest last", () => {
  rememberPrompt("one");
  rememberPrompt("  ");
  expect(recallPrompt(-1, "")).toBe("one");
  expect(recallPrompt(-1, "one")).toBe("two");
  expect(recallPrompt(-1, "two")).toBeNull();
});
