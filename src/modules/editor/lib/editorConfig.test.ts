import { describe, expect, it } from "vitest";
import { applyOnSave, globToRegExp, indentUnitFor, parseEditorConfig, resolveEditorConfig } from "./editorConfig";

const ROOT = `# top-most
root = true

[*]
indent_style = space
indent_size = 2
end_of_line = lf
insert_final_newline = true
trim_trailing_whitespace = true

[*.md]
trim_trailing_whitespace = false

[{Makefile,*.mk}]
indent_style = tab

[*.{py,rs}]
indent_size = 4

[lib/**.js]
indent_size = 8
`;

describe("parseEditorConfig", () => {
  it("reads root, sections and properties, case-insensitively", () => {
    const p = parseEditorConfig("Root = TRUE\r\n[*.py]\nIndent_Size = 4 # comment\n");
    expect(p.root).toBe(true);
    expect(p.sections).toEqual([{ glob: "*.py", props: { indent_size: "4" } }]);
  });
});

describe("globToRegExp", () => {
  it("matches file names at any depth when the glob has no slash", () => {
    expect(globToRegExp("*.js").test("a/b/c.js")).toBe(true);
    expect(globToRegExp("*.js").test("c.ts")).toBe(false);
  });
  it("anchors globs with a slash to the config's folder", () => {
    expect(globToRegExp("lib/**.js").test("lib/x/y.js")).toBe(true);
    expect(globToRegExp("lib/**.js").test("src/lib/y.js")).toBe(false);
    expect(globToRegExp("/src/*.ts").test("src/a.ts")).toBe(true);
  });
  it("supports braces, ranges, classes and ?", () => {
    expect(globToRegExp("*.{py,rs}").test("x/m.rs")).toBe(true);
    expect(globToRegExp("{Makefile,*.mk}").test("Makefile")).toBe(true);
    expect(globToRegExp("file{1..3}.txt").test("file2.txt")).toBe(true);
    expect(globToRegExp("file{1..3}.txt").test("file4.txt")).toBe(false);
    expect(globToRegExp("[ab].c").test("b.c")).toBe(true);
    expect(globToRegExp("[!ab].c").test("b.c")).toBe(false);
    expect(globToRegExp("?.c").test("x.c")).toBe(true);
  });
});

describe("resolveEditorConfig", () => {
  it("merges matching sections, later ones winning", () => {
    expect(resolveEditorConfig("/w/src/app.py", [{ dir: "/w", text: ROOT }])).toEqual({
      indent_style: "space", indent_size: 4, end_of_line: "lf", insert_final_newline: true, trim_trailing_whitespace: true,
    });
    expect(resolveEditorConfig("/w/docs/a.md", [{ dir: "/w", text: ROOT }]).trim_trailing_whitespace).toBe(false);
    expect(resolveEditorConfig("/w/Makefile", [{ dir: "/w", text: ROOT }]).indent_style).toBe("tab");
    expect(resolveEditorConfig("/w/lib/deep/x.js", [{ dir: "/w", text: ROOT }]).indent_size).toBe(8);
  });

  it("lets a nearer file override, and stops at root = true", () => {
    const configs = [
      { dir: "C:\\w\\pkg", text: "[*.ts]\nindent_size = 4\n" },
      { dir: "C:/w", text: ROOT },
      { dir: "C:/", text: "[*]\nindent_style = tab\n" },
    ];
    expect(resolveEditorConfig("C:/w/pkg/a.ts", configs)).toMatchObject({ indent_style: "space", indent_size: 4 });
  });

  it("ignores configs that aren't above the file", () => {
    expect(resolveEditorConfig("/other/a.py", [{ dir: "/w", text: ROOT }])).toEqual({});
  });
});

describe("applying", () => {
  it("gives the indent unit", () => {
    expect(indentUnitFor({ indent_style: "tab" })).toBe("\t");
    expect(indentUnitFor({ indent_style: "space", indent_size: 2 })).toBe("  ");
    expect(indentUnitFor({})).toBeNull();
  });

  it("trims trailing whitespace and fixes the final newline on save", () => {
    expect(applyOnSave("a  \nb\t\nc", { trim_trailing_whitespace: true, insert_final_newline: true })).toBe("a\nb\nc\n");
    expect(applyOnSave("a\n\n", { insert_final_newline: false })).toBe("a");
    expect(applyOnSave("keep  \n", {})).toBe("keep  \n");
  });
});
