import { describe, expect, it } from "vitest";
import { filesFrom, hiddenLines, mergeSpans, placesInDiff } from "./model";

const at = (...l: number[]) => l.map((n) => ({ from: n, to: n }));

describe("hiddenLines", () => {
  it("leaves context around each place", () => {
    expect(hiddenLines(at(10, 50), 100)).toEqual([{ from: 1, to: 7 }, { from: 13, to: 47 }, { from: 53, to: 100 }]);
  });

  it("shows small gaps rather than folding them", () => {
    expect(hiddenLines(at(5, 12), 16)).toEqual([]);
    expect(hiddenLines(at(6), 8)).toEqual([{ from: 1, to: 3 }]);
  });

  it("copes with places past the end and with none", () => {
    expect(hiddenLines(at(500), 20)).toEqual([{ from: 1, to: 17 }]);
    expect(hiddenLines([], 20)).toEqual([]);
  });
});

describe("filesFrom", () => {
  it("groups by file and joins neighbours", () => {
    expect(filesFrom([{ path: "C:\\a.ts", line: 4 }, { path: "/b.ts", line: 1, endLine: 3 }, { path: "c:/a.ts", line: 3 }])).toEqual([
      { path: "C:\\a.ts", spans: [{ from: 3, to: 4 }] },
      { path: "/b.ts", spans: [{ from: 1, to: 3 }] },
    ]);
    expect(mergeSpans([{ from: 1, to: 9 }, { from: 2, to: 3 }])).toEqual([{ from: 1, to: 9 }]);
  });
});

describe("placesInDiff", () => {
  it("reads changed lines per file", () => {
    const diff = ["diff --git a/x.ts b/x.ts", "--- a/x.ts", "+++ b/x.ts", "@@ -3 +3,2 @@ fn", "-old", "+new", "+++ b/fake.ts", "@@ -9,2 +10,0 @@", "-a", "-b", "--- a/gone.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-x", '--- "a/caf\\303\\251.ts"', '+++ "b/caf\\303\\251.ts"', "@@ -0,0 +1 @@", "+y"].join("\n");
    expect(placesInDiff(diff, "C:\\p\\")).toEqual([
      { path: "C:/p/x.ts", line: 3, endLine: 4 },
      { path: "C:/p/x.ts", line: 10, endLine: 10 },
      { path: "C:/p/café.ts", line: 1, endLine: 1 },
    ]);
  });
});
