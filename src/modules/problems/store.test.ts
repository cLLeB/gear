import { beforeEach, describe, expect, it } from "vitest";
import { byFile, clearServerProblems, countProblems, dropReported, type Problem, problemsText, setEditorProblems, setReport, setServerProblems, useProblems } from "./store";

const p = (path: string, line: number, message: string, severity: Problem["severity"] = "error", source = "ts"): Problem => ({ path, line, column: 1, severity, message, source });
const files = () => byFile(useProblems.getState());

beforeEach(() => useProblems.setState({ editors: {}, servers: {}, reports: [] }));

describe("problems", () => {
  it("merges sources, says each thing once, and puts files with errors first", () => {
    setEditorProblems("C:\\w\\a.ts", [p("C:\\w\\a.ts", 3, "unused", "warning")]);
    setServerProblems("C:/w/b.rs", [p("C:/w/b.rs", 1, "mismatched types")]);
    setReport({ id: "tsc", label: "tsc", problems: [p("c:/w/a.ts", 3, "Unused", "warning", "tsc"), p("c:/w/a.ts", 1, "other", "warning", "tsc")] });
    expect(files().map((f) => [f.path, f.problems.map((x) => x.message)])).toEqual([["C:/w/b.rs", ["mismatched types"]], ["C:\\w\\a.ts", ["other", "unused"]]]);
    expect(countProblems(files())).toEqual({ errors: 1, warnings: 2, notes: 0 });
    // tsc and rustc put their code in front of the text the server gives.
    setReport({ id: "tsc", label: "tsc", problems: [p("c:/w/a.ts", 3, "TS6133: unused", "warning", "tsc"), p("C:/w/b.rs", 1, "error[E0308]: mismatched types", "error", "rustc")] });
    expect(files().flatMap((f) => f.problems)).toHaveLength(2);
  });

  it("trusts the open editor over what a server said before", () => {
    setServerProblems("/w/a.rs", [p("/w/a.rs", 1, "old")]);
    setEditorProblems("/w/a.rs", []);
    expect(files()).toEqual([]);
    setEditorProblems("/w/a.rs", null);
    expect(files()).toHaveLength(1);
    clearServerProblems("/w");
    expect(files()).toEqual([]);
  });

  it("replaces a report by the next run, and forgets dismissed ones", () => {
    const a = p("/w/a.ts", 1, "a");
    setReport({ id: "x", label: "x", problems: [a, p("/w/a.ts", 2, "b")] });
    dropReported(new Set([a]));
    expect(files()[0].problems.map((x) => x.message)).toEqual(["b"]);
    setReport({ id: "x", label: "x", problems: [] });
    expect(useProblems.getState().reports).toEqual([]);
  });

  it("writes paths relative to the project for an AI", () => {
    setReport({ id: "x", label: "x", problems: [p("C:\\w\\src\\a.ts", 4, "bad"), p("D:/o.ts", 1, "far")] });
    expect(problemsText(files(), "C:/W")).toBe("src/a.ts:4:1: error (ts): bad\nD:/o.ts:1:1: error (ts): far");
    expect(problemsText(files(), null, 1)).toContain("…and 1 more");
  });
});
