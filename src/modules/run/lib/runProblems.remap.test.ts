import { ChangeSet, Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { remapProblems, type RunProblem } from "./runProblems";

const doc = (s: string) => Text.of(s.split("\n"));
const prob = (line: number): RunProblem => ({ line, message: `p${line}`, severity: "error", source: "python", file: "a.py", path: "/w/a.py" }) as RunProblem;

describe("run problems after an edit", () => {
  it("drops problems on edited lines and moves the rest", () => {
    const before = doc("a\nb\nc\nd");
    // Delete line 2 ("b\n").
    const changes = ChangeSet.of({ from: 2, to: 4 }, before.length);
    const after = changes.apply(before);
    expect(remapProblems([prob(1), prob(2), prob(4)], before, after, changes).map((p) => [p.message, p.line])).toEqual([
      ["p1", 1],
      ["p4", 3],
    ]);
  });

  it("follows lines when code is added above", () => {
    const before = doc("x\ny");
    const changes = ChangeSet.of({ from: 0, insert: "new\n" }, before.length);
    expect(remapProblems([prob(2)], before, changes.apply(before), changes)[0].line).toBe(3);
  });
});
