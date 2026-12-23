import { expect, it } from "vitest";
import { isLongPaste, pasteName } from "./pasted";

it("only long text becomes an attachment", () => {
  expect(isLongPaste("short\ntext")).toBe(false);
  expect(isLongPaste("x".repeat(2500))).toBe(true);
  expect(isLongPaste("a\n".repeat(29))).toBe(false);
  expect(isLongPaste("a\n".repeat(31))).toBe(true);
});

it("names it by its first line, uniquely", () => {
  const n = pasteName('\n  Error: "x" <failed> at line\nb\n', []);
  expect(n).toBe("pasted 2 lines: Error: x failed at line");
  expect(pasteName("a\nb", ["pasted 2 lines: a"])).toBe("pasted 2 lines: a (2)");
});
