import { describe, expect, it } from "vitest";
import { cellAt, dedent, programOf, selectionCommand, selectionLanguage, toBase64 } from "./selection";

const decode = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));

describe("dedent", () => {
  it("removes shared indentation but keeps nesting", () => {
    expect(dedent("    if x:\n        y()\n\n    z()")).toBe("if x:\n    y()\n\nz()");
  });
  it("handles tabs and CRLF", () => {
    expect(dedent("\tpass\r\n\t\tmore")).toBe("pass\n\tmore");
  });
});

describe("selectionCommand", () => {
  it("pads Python code so tracebacks show the file's own line numbers", () => {
    const cmd = selectionCommand("python", "python", "  print('ok')\n  1/0", "C:/w/a.py", 3);
    const [, code, file] = /b64decode\('([^']+)'\).decode\(\),b\.b64decode\('([^']+)'\)/.exec(cmd)!;
    expect(decode(code)).toBe("\n\nprint('ok')\n1/0");
    expect(decode(file)).toBe("C:/w/a.py");
    expect(cmd.startsWith('python -c "')).toBe(true);
  });

  it("keeps quotes and dollar signs away from the shell", () => {
    const cmd = selectionCommand("node", "node", 'console.log("$HOME `x`")', "/w/a.js", 1);
    expect(cmd).not.toMatch(/\$HOME|`/);
    expect(decode(/'([^']+)','base64'/.exec(cmd)![1])).toBe('console.log("$HOME `x`")');
  });

  it("encodes non-ASCII text as UTF-8", () => {
    expect(decode(toBase64("print('héllo ✓')"))).toBe("print('héllo ✓')");
  });
});

describe("programOf", () => {
  it("takes what comes before the file", () => {
    expect(programOf("..\\.venv\\Scripts\\python.exe a.py", "a.py")).toBe("..\\.venv\\Scripts\\python.exe");
    expect(programOf("uv run python a.py --n 3", "a.py")).toBe("uv run python");
    expect(programOf("node a.js", "a.js")).toBe("node");
  });
  it("refuses commands that don't run the file directly", () => {
    expect(programOf("cargo run", "main.rs")).toBeNull();
  });
});

describe("cellAt", () => {
  const file = ["import x", "# %% load", "a = 1", "b = 2", "# %% plot", "plot(a)", "", "// %% not js here"];

  it("is null without markers", () => {
    expect(cellAt(["a", "b"], 1)).toBeNull();
  });

  it("finds the cell around the cursor, markers excluded", () => {
    expect(cellAt(file, 3)).toEqual({ startLine: 3, endLine: 4 });
    expect(cellAt(file, 2)).toEqual({ startLine: 3, endLine: 4 });
    expect(cellAt(file, 6)).toEqual({ startLine: 6, endLine: 7 });
  });

  it("treats the lines above the first marker as a cell", () => {
    expect(cellAt(file, 1)).toEqual({ startLine: 1, endLine: 1 });
  });

  it("is null for an empty cell", () => {
    expect(cellAt(["# %%", "# %%"], 1)).toBeNull();
  });
});

describe("selectionLanguage", () => {
  it("only Python and Node take selections", () => {
    expect(selectionLanguage("python")).toBe("python");
    expect(selectionLanguage("node")).toBe("node");
    expect(selectionLanguage("rust")).toBeNull();
  });
});
