import { describe, expect, it } from "vitest";
import { uriKey } from "./uri";
import { applyChanges, editsByFile, toChanges } from "./workspaceEdit";

const e = (l1: number, c1: number, l2: number, c2: number, newText: string) => ({ range: { start: { line: l1, character: c1 }, end: { line: l2, character: c2 } }, newText });
const apply = (t: string, edits: ReturnType<typeof e>[]) => applyChanges(t, toChanges(t, edits));

describe("workspace edits", () => {
  it("knows a file however the server spells its address", () => {
    expect(uriKey("file:///c%3A/Work/a.ts")).toBe(uriKey("file:///C:/work/a.ts"));
    expect(uriKey("file:///home/A.ts")).not.toBe(uriKey("file:///home/a.ts"));
  });

  it("groups edits by file from either form, and prefers documentChanges", () => {
    const a = "file:///C:/p/a.ts";
    expect(editsByFile({ changes: { [a]: [e(0, 0, 0, 1, "x")], "file:///C:/p/b.ts": [e(1, 0, 1, 1, "y")] } }).files.map((f) => f.path)).toEqual(["C:/p/a.ts", "C:/p/b.ts"]);
    const both = editsByFile({ changes: { [a]: [e(0, 0, 0, 1, "x")] }, documentChanges: [{ textDocument: { uri: a }, edits: [e(0, 0, 0, 1, "x")] }, { textDocument: { uri: "file:///c%3A/p/a.ts" }, edits: [e(2, 0, 2, 1, "z")] }] });
    expect(both.files).toHaveLength(1);
    expect(both.files[0].edits).toHaveLength(2);
    expect(editsByFile({ documentChanges: [{ kind: "rename" }] }).fileOperations).toBe(true);
    expect(editsByFile({ documentChanges: [{ kind: "create", uri: "file:///C:/p/new.ts" }, { textDocument: { uri: "file:///C:/p/new.ts" }, edits: [e(0, 0, 0, 0, "x")] }] })).toEqual({ fileOperations: false, files: [{ path: "C:/p/new.ts", edits: [e(0, 0, 0, 0, "x")], create: true }] });
  });

  it("applies edits in any order, keeping the file's line endings", () => {
    expect(apply("let a = 1;\r\nuse(a);\r\n", [e(1, 4, 1, 5, "total"), e(0, 4, 0, 5, "total"), e(1, 7, 1, 7, "\nend")])).toBe("let total = 1;\r\nuse(total);\r\nend\r\n");
    expect(apply("a\nb", [e(0, 0, 0, 0, "1"), e(0, 0, 0, 0, "2"), e(9, 0, 9, 0, "!")])).toBe("12a\nb!");
    expect(apply("ab\ncd", [e(0, 99, 1, 0, "")])).toBe("abcd");
  });

  it("refuses edits that overlap", () => {
    expect(() => toChanges("abcdef", [e(0, 0, 0, 4, "x"), e(0, 2, 0, 5, "y")])).toThrow(/overlap/);
  });
});
