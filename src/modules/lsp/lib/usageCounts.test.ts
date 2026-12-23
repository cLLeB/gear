import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { countedSymbols, usageLabel, usesOf } from "./usageCounts";

const doc = Text.of(["export class Shape {", "  area() {", "    const size = 1;", "  }", "}", "export const twice = (n: number) => n * 2;", "const limit = 5;", "export function twice2() {}"]);
const at = (line: number, character: number, length = 1) => ({ start: { line, character }, end: { line, character: character + length } });

describe("usage counts", () => {
  it("count classes, methods and functions, not plain values or locals", () => {
    const found = countedSymbols(
      [
        { name: "Shape", kind: 5, range: at(0, 0), selectionRange: at(0, 13), children: [{ name: "area", kind: 6, range: at(1, 2), selectionRange: at(1, 2), children: [{ name: "size", kind: 14, range: at(2, 10), selectionRange: at(2, 10) }] }] },
        { name: "twice", kind: 14, range: at(5, 13), selectionRange: at(5, 13) },
        { name: "limit", kind: 14, range: at(6, 6), selectionRange: at(6, 6) },
      ],
      doc,
    );
    expect(found.map((f) => [f.name, f.at.line])).toEqual([["Shape", 0], ["area", 1], ["twice", 5]]);
  });

  it("find the name when a server gives the whole declaration", () => {
    const [f] = countedSymbols([{ name: "twice2", kind: 12, location: { uri: "file:///a.ts", range: at(7, 0, 27) } }], doc);
    expect(f.at).toEqual({ line: 7, character: 16 });
    expect(countedSymbols([{ name: "<function>", kind: 12, range: at(7, 0) }], doc)).toEqual([]);
  });

  it("leave the declaration out", () => {
    const uses = usesOf([{ uri: "file:///c%3A/a.ts", range: at(0, 13) }, { uri: "file:///C:/a.ts", range: at(4, 2) }, { uri: "file:///C:/b.ts", range: at(0, 13) }], "file:///C:/a.ts", { line: 0, character: 13 });
    expect(uses).toHaveLength(2);
    expect([0, 1, 2].map(usageLabel)).toEqual(["no usages", "1 usage", "2 usages"]);
  });
});
