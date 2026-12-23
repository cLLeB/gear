import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { lineHunks } from "../textTools/lineChanges";
import { type Edited, linesToShow, lostNames, nextEditPrompt, readNextEdit } from "./nextEditPrompt";

const before = "const price = 1;\nshow(price);\nlog(price);\n";
const after = "const cost = 1;\nshow(price);\nlog(price);\n";
const doc = Text.of(after.split("\n"));
const edits: Edited[] = [{ file: null, hunks: lineHunks(before, after), now: doc }];
const apply = (answer: string) => {
  const e = readNextEdit(answer, doc, edits);
  return e && after.slice(0, e.from) + e.insert + after.slice(e.to);
};

describe("guessing the next edit", () => {
  it("tells what changed and shows the file with numbers", () => {
    const p = nextEditPrompt({ doc, cursorLine: 1, edits, path: "a.ts" });
    expect(p).toContain("Line 1:\n- const price = 1;\n+ const cost = 1;");
    expect(p).toContain("2| show(price);");
    expect(lostNames(edits)).toEqual(["price"]);
  });

  it("shows a big file around the cursor and where the old name still is", () => {
    const big = Text.of(Array.from({ length: 2000 }, (_, i) => (i === 1500 ? "use(price)" : `line ${i}`)));
    const shown = linesToShow(big, 100, ["price"]);
    expect(shown).toContain(100);
    expect(shown).toContain(1501);
    expect(shown.length).toBeLessThan(200);
  });

  it("reads each kind of answer", () => {
    expect(apply("LINES 2-2\nshow(cost);")).toBe("const cost = 1;\nshow(cost);\nlog(price);\n");
    expect(apply("```\nLINES 2-3\n2| show(cost);\n3| log(cost);\n```")).toBe("const cost = 1;\nshow(cost);\nlog(cost);\n");
    expect(apply("AFTER 3\ndone();")).toBe("const cost = 1;\nshow(price);\nlog(price);\ndone();\n");
    expect(apply("AFTER 0\n// top")).toBe(`// top\n${after}`);
    expect(apply("DELETE 3-3")).toBe("const cost = 1;\nshow(price);\n");
  });

  it("drops answers that are no help", () => {
    for (const bad of ["NONE", "", "Sure! Change line 2.", "LINES 2-2\nshow(price);", "LINES 1-1\nconst price = 1;", "DELETE 1-1", "LINES 9-9\nx", "LINES 3-2\nx", "AFTER 1\nshow(price);", "LINES 2-2\n"]) expect(apply(bad), bad).toBeNull();
  });
});
