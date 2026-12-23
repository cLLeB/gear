import { describe, expect, it } from "vitest";
import { activeRange } from "./signatureHelp";

const text = (label: string, params: (string | [number, number])[], active: number) => {
  const r = activeRange({ label, parameters: params.map((l) => ({ label: l })) }, active);
  return r && label.slice(...r);
};

describe("the current parameter", () => {
  it("is found by position or by name", () => {
    expect(text("add(a: number, b: number): number", [[4, 13], [15, 24]], 1)).toBe("b: number");
    expect(text("a(a: string, b?: string): void", ["a: string", "b?: string"], 0)).toBe("a: string");
    expect(activeRange({ label: "a(a, a1)", parameters: [{ label: "a" }, { label: "a1" }] }, 1)).toEqual([5, 7]);
  });
  it("is nothing past the last one", () => {
    expect(text("f(a)", ["a"], 1)).toBeNull();
    expect(text("f()", [], 0)).toBeNull();
  });
});
