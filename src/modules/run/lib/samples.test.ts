import { describe, expect, it } from "vitest";
import { findSampleCases, judge, normalizeOutput } from "./samples";

describe("findSampleCases", () => {
  it("pairs stem.in with stem.out, .ans or .expected", () => {
    expect(findSampleCases("sum", ["sum.py", "sum.in", "sum.out", "other.in"])).toEqual([
      { name: "sum", input: "sum.in", expected: "sum.out" },
    ]);
    expect(findSampleCases("sum", ["sum.in", "sum.ans"])[0].expected).toBe("sum.ans");
  });

  it("finds numbered cases in order", () => {
    const names = ["sum.10.in", "sum.10.out", "sum.2.in", "sum.2.out", "sum-3.in", "sum_4.in", "sum_4.expected"];
    expect(findSampleCases("sum", names).map((c) => c.name)).toEqual(["sum_4", "sum-3", "sum.2", "sum.10"].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
    expect(findSampleCases("sum", names).find((c) => c.name === "sum-3")?.expected).toBeNull();
  });

  it("understands input.txt / output.txt", () => {
    expect(findSampleCases("main", ["input.txt", "output.txt", "input2.txt", "expected2.txt"])).toEqual([
      { name: "input", input: "input.txt", expected: "output.txt" },
      { name: "input2", input: "input2.txt", expected: "expected2.txt" },
    ]);
  });

  it("takes every .in inside a sample folder", () => {
    expect(findSampleCases("main", ["tests/1.in", "tests/1.out", "tests/2.in"])).toEqual([
      { name: "1", input: "tests/1.in", expected: "tests/1.out" },
      { name: "2", input: "tests/2.in", expected: null },
    ]);
  });

  it("does not take another program's cases or match case-insensitively wrong", () => {
    expect(findSampleCases("a", ["ab.in", "b.in"])).toEqual([]);
    expect(findSampleCases("Sum", ["SUM.IN", "sum.OUT"])[0]).toMatchObject({ input: "SUM.IN", expected: "sum.OUT" });
  });

  it("escapes regex characters in the stem", () => {
    expect(findSampleCases("a+b", ["a+b.in", "aab.in"]).map((c) => c.input)).toEqual(["a+b.in"]);
  });
});

describe("judge", () => {
  it("ignores CRLF, trailing spaces and trailing blank lines", () => {
    expect(normalizeOutput("1 \r\n2\t\r\n\r\n")).toBe("1\n2");
    expect(judge("3\r\n4  \n\n", "3\n4\n")).toEqual({ kind: "pass" });
  });

  it("points at the first differing line", () => {
    expect(judge("1\n2\n4\n", "1\n2\n3\n")).toEqual({ kind: "fail", line: 3, expected: "3", actual: "4" });
    expect(judge("1\n", "1\n2\n")).toEqual({ kind: "fail", line: 2, expected: "2", actual: "(no more lines)" });
  });

  it("has no verdict without an expected file", () => {
    expect(judge("x", null)).toEqual({ kind: "noExpected" });
  });
});
