import { describe, expect, it } from "vitest";
import { Text } from "@codemirror/state";
import { hunkAt, lineChanges, lineHunks, revertHunk } from "./lineChanges";

describe("lineChanges", () => {
  it("marks added, modified and deleted lines", () => {
    const base = "a\nb\nc\nd\ne";
    const current = "a\nB\nc\nnew1\nnew2\nd";
    expect(lineChanges(base, current)).toEqual([
      { line: 2, kind: "modified" },
      { line: 4, kind: "added" },
      { line: 5, kind: "added" },
      { line: 6, kind: "deleted" },
    ]);
  });

  it("reports a deletion at the top on line 1", () => {
    expect(lineChanges("x\na\nb", "a\nb")).toEqual([{ line: 1, kind: "deleted" }]);
  });

  it("is empty for identical text", () => {
    expect(lineChanges("same\ntext", "same\ntext")).toEqual([]);
  });
});

describe("revertHunk", () => {
  const undone = (base: string, current: string, i = 0) => {
    const doc = Text.of(current.split("\n"));
    const c = revertHunk(doc, lineHunks(base, current)[i]);
    return current.slice(0, c.from) + c.insert + current.slice(c.to);
  };

  it("puts the old text back exactly, wherever the change is", () => {
    const base = "a\nb\nc\n";
    for (const current of ["X\nb\nc\n", "b\nc\n", "a\nc\n", "a\nb\nc", "a\nb\n", "a\nb\nc\nd", "new\na\nb\nc\n", "a\nb\nnew\nlines\nc\n", "", "a\nB1\nB2\nc\n"]) expect(undone(base, current), JSON.stringify(current)).toBe(base);
    expect(undone("a", "a\nb")).toBe("a");
    expect(undone("a\nb", "a")).toBe("a\nb");
  });

  it("leaves the other changes alone", () => {
    expect(undone("a\nb\nc\nd\ne", "A\nb\nc\nd\nE", 1)).toBe("A\nb\nc\nd\ne");
  });
});

describe("hunkAt", () => {
  it("finds a change by any of its lines, and a removal by the line after it", () => {
    const hunks = lineHunks("a\nb\nc\nd\ne", "a\nB\nB2\nc\nd");
    expect(hunkAt(hunks, 3, 5)?.old).toEqual(["b"]);
    expect(hunkAt(hunks, 4, 5)).toBeNull();
    expect(hunkAt(hunks, 5, 5)?.old).toEqual(["e"]);
  });
});

describe("lineHunks", () => {
  it("stays quick when a big file is rewritten", () => {
    const text = (n: number, s: string) => Array.from({ length: n }, (_, i) => `${s} ${i}`).join("\n");
    const started = performance.now();
    const base = text(20_000, "old");
    const current = text(20_000, "new");
    const hunks = lineHunks(base, current);
    expect(performance.now() - started).toBeLessThan(3000);
    const doc = Text.of(current.split("\n"));
    const c = revertHunk(doc, hunks[0]);
    expect(hunks).toHaveLength(1);
    expect(current.slice(0, c.from) + c.insert + current.slice(c.to)).toBe(base);
  });
});
