import { describe, expect, it } from "vitest";
import { anchor, batches, newFileDiff, numberedDiffs, parseFindings, toReviewProblems } from "./findings";

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -10,3 +10,4 @@ function x() {
 keep
-old
+new one
+--- not a header
 end
\\ No newline at end of file
diff --git a/gone.ts b/gone.ts
--- a/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-x
diff --git a/package-lock.json b/package-lock.json
--- a/package-lock.json
+++ b/package-lock.json
@@ -1 +1 @@
-x
+y
diff --git "a/with \\"q\\".ts" "b/with \\"q\\".ts"
--- "a/with \\"q\\".ts"
+++ "b/with \\"q\\".ts"
@@ -0,0 +1 @@
+z
`;

describe("what is reviewed", () => {
  it("numbers the new file's lines and leaves out deleted and lock files", () => {
    const files = numberedDiffs(DIFF);
    expect(files.map((f) => f.path)).toEqual(["src/a.ts", 'with "q".ts']);
    expect(files[0].text.split("\n")).toEqual(["…", "   10  keep", "      -old", "   11 +new one", "   12 +--- not a header", "   13  end"]);
    expect(newFileDiff("n.ts", "a\r\nb\n").text).toBe("    1 +a\n    2 +b");
  });
  it("is split into requests without losing a line", () => {
    const text = Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n");
    const b = batches([{ path: "big", text }, { path: "s", text: "x" }], 100);
    expect(b.every((g) => g.reduce((n, f) => n + f.text.length, 0) <= 100)).toBe(true);
    expect(b.flat().filter((f) => f.path === "big").map((f) => f.text).join("\n")).toBe(text);
    expect(b.flat().pop()).toEqual({ path: "s", text: "x" });
  });
});

describe("findings", () => {
  const item = { file: "src/a.ts", line: 3, code: "go()", severity: "error", problem: "It breaks.", fix: "Await it." };
  it("are read with prose or a fence around them", () => {
    expect(parseFindings(`Checked [2 files]:\n\`\`\`json\n${JSON.stringify([item])}\n\`\`\`\nDone [ok].`)).toEqual([{ file: "src/a.ts", line: 3, code: "go()", severity: "error", message: "It breaks. Await it." }]);
    expect(parseFindings("[]")).toEqual([]);
    expect(parseFindings("Looks good to me")).toBeNull();
    expect(parseFindings(JSON.stringify([{ ...item, severity: "critical", line: "x" }, { file: "a" }]))).toMatchObject([{ severity: "warning", line: 1 }]);
  });
  it("land on the line that was quoted, nearest first", () => {
    const text = "go()\n\n\n  go( )\n  go()\nconst value = go();";
    expect(anchor(text, 4, "go()")).toBe(5);
    expect(anchor(text, 2, "go()")).toBe(1);
    expect(anchor(text, 1, "value = go()")).toBe(6);
    expect(anchor(text, 99, "missing")).toBe(6);
  });
  it("about files that weren't reviewed are dropped", () => {
    const f = parseFindings(JSON.stringify([item, { ...item, file: "other.ts" }]))!;
    expect(toReviewProblems(f, "C:\\w\\", new Map([["src/a.ts", "a\ngo()"]]))).toEqual([{ path: "C:\\w/src/a.ts", line: 2, column: 1, severity: "error", message: "It breaks. Await it.", source: "AI review" }]);
  });
});
