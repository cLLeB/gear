import { describe, expect, it } from "vitest";
import { groupPlaces, placesOf } from "./peek";

const range = (line: number, character = 0) => ({ start: { line, character }, end: { line, character: character + 3 } });

describe("peek", () => {
  it("reads one place, a list and links, each place once", () => {
    expect(placesOf(null)).toEqual([]);
    expect(placesOf({ uri: "file:///a.ts", range: range(1) })).toHaveLength(1);
    expect(placesOf([{ targetUri: "file:///b.ts", targetRange: range(0), targetSelectionRange: range(4, 2) }])).toEqual([{ uri: "file:///b.ts", range: range(4, 2) }]);
    expect(placesOf([{ uri: "file:///C:/a.ts", range: range(1) }, { uri: "file:///c%3A/a.ts", range: range(1) }])).toHaveLength(1);
  });

  it("puts the file being read first and the places in reading order", () => {
    const places = [
      { uri: "file:///C:/w/z.ts", range: range(9) },
      { uri: "file:///C:/w/b.ts", range: range(1) },
      { uri: "file:///C:/w/z.ts", range: range(2) },
      { uri: "file:///C:/w/a.ts", range: range(1) },
    ];
    const files = groupPlaces(places, "file:///c%3A/w/z.ts");
    expect(files.map((f) => f.path.split("/").pop())).toEqual(["z.ts", "a.ts", "b.ts"]);
    expect(files[0].places.map((p) => p.range.start.line)).toEqual([2, 9]);
  });
});
