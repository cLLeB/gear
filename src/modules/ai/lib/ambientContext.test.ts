import { describe, expect, it } from "vitest";
import { ambientLabel, ambientNote, displayPath } from "./ambientContext";

describe("ambient context", () => {
  it("shows paths relative to the workspace", () => {
    expect(displayPath("C:\\w\\src\\a.py", "C:/w")).toBe("src/a.py");
    expect(displayPath("/elsewhere/b.py", "/w")).toBe("/elsewhere/b.py");
  });

  it("points at the open file without pasting it", () => {
    expect(ambientNote({ path: "/w/src/a.py" }, "/w")).toBe("(I have src/a.py open in the editor.)");
    expect(ambientNote(null, "/w")).toBe("");
  });

  it("includes the selected lines", () => {
    const note = ambientNote({ path: "/w/a.py", selection: { startLine: 3, endLine: 5, text: "x = 1\ny = 2" } }, "/w");
    expect(note).toBe("(I have a.py open, with lines 3-5 selected:)\n```\nx = 1\ny = 2\n```");
  });

  it("uses a fence the selection can't close early", () => {
    expect(ambientNote({ path: "/w/r.md", selection: { startLine: 1, endLine: 1, text: "```js" } }, "/w")).toContain("~~~~\n```js\n~~~~");
  });

  it("labels the chip", () => {
    expect(ambientLabel({ path: "/w/src/a.py" })).toBe("a.py");
    expect(ambientLabel({ path: "/w/a.py", selection: { startLine: 3, endLine: 5, text: "x" } })).toBe("a.py:3-5");
  });
});
