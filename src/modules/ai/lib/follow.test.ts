import { expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
const { lineOf, placeOf } = await import("./follow");

it("knows where a finished call was", () => {
  expect(placeOf("read_file", { path: "a.ts", offset: 40 }, {})).toEqual({ path: "a.ts", line: 40 });
  expect(placeOf("edit", { path: "a.ts", new_string: "x" }, { ok: true })).toEqual({ path: "a.ts", find: "x" });
  expect(placeOf("multi_edit", { path: "a.ts", edits: [{ new_string: "y" }] }, {})).toEqual({ path: "a.ts", find: "y" });
  expect(placeOf("edit", { path: "a.ts" }, { error: "no" })).toBeNull();
  expect(placeOf("edit", { path: "a.ts" }, { queued_for_plan_review: true })).toBeNull();
  expect(placeOf("bash_run", { command: "ls" }, {})).toBeNull();
});

it("finds the line of an edit", () => {
  expect(lineOf("a\r\nb\r\nhello()\r\n", "hello()")).toBe(3);
  expect(lineOf("a\n  first line\nformatted", "first line\nother")).toBe(2);
  expect(lineOf("a", "zzzz")).toBe(1);
});
