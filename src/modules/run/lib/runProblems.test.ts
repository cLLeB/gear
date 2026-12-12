import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { clearRunProblems, problemRange, problemsFromOutput, runProblemsFor, setRunProblems } from "./runProblems";

const traceback = [
  "Traceback (most recent call last):",
  '  File "C:\\w\\src\\boom.py", line 2, in <module>',
  "    1/0",
  "ZeroDivisionError: division by zero",
].join("\r\n");

describe("run problems", () => {
  it("turns a traceback into a problem on the right file", () => {
    const found = problemsFromOutput(traceback, "C:\\w\\src");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ line: 2, severity: "error", message: "ZeroDivisionError: division by zero" });
    setRunProblems(found);
    expect(runProblemsFor("c:/w/src/boom.py")).toHaveLength(1);
    expect(runProblemsFor("C:\\w\\src\\other.py")).toHaveLength(0);
    clearRunProblems();
    expect(runProblemsFor("c:/w/src/boom.py")).toHaveLength(0);
  });

  it("resolves compiler paths relative to where the run happened", () => {
    const found = problemsFromOutput("main.c:3:5: error: expected ';' before 'return'\n", "/w");
    expect(found[0]).toMatchObject({ path: "/w/main.c", line: 3, column: 5 });
  });
});

describe("problemRange", () => {
  const doc = Text.of(["import os", "    total = count + 1", "print(total)"]);

  it("underlines the word at a column", () => {
    expect(problemRange(doc, { line: 2, column: 13 })).toEqual({ from: 10 + 12, to: 10 + 17 });
  });

  it("underlines the line's text without indentation when there is no column", () => {
    expect(problemRange(doc, { line: 2, column: null })).toEqual({ from: 14, to: 31 });
  });

  it("ignores lines past the end", () => {
    expect(problemRange(doc, { line: 9, column: null })).toBeNull();
  });
});
