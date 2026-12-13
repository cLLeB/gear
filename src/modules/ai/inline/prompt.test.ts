import { describe, expect, it } from "vitest";
import { inlinePrompt, replacementFrom, targetFor } from "./prompt";

const doc = "def f(x):\n    y = x + 1\n    return y\n\nprint(f(2))\n";

describe("inline edit targets", () => {
  it("widens a selection to whole lines", () => {
    const from = doc.indexOf("x + 1");
    const t = targetFor(doc, from, from + 3);
    expect(doc.slice(t.from, t.to)).toBe("    y = x + 1");
    expect(t.insert).toBe(false);
  });

  it("doesn't take the next line when the selection ends at its start", () => {
    const from = doc.indexOf("    y");
    const to = doc.indexOf("    return");
    const t = targetFor(doc, from, to);
    expect(doc.slice(t.from, t.to)).toBe("    y = x + 1");
  });

  it("writes on a blank line, or after the cursor's line", () => {
    const blank = doc.indexOf("\n\n") + 1;
    expect(targetFor(doc, blank, blank)).toEqual({ from: blank, to: blank, insert: true });
    const inLine = doc.indexOf("return");
    const t = targetFor(doc, inLine, inLine);
    expect(t.insert).toBe(true);
    expect(t.from).toBe(doc.indexOf("\n", inLine));
  });
});

describe("inline edit prompt and reply", () => {
  it("marks the region inside its context", () => {
    const from = doc.indexOf("    y");
    const t = targetFor(doc, from, from + 5);
    const p = inlinePrompt(doc, t, "use a better name", "python", "a.py");
    expect(p).toContain("File: a.py");
    expect(p).toContain("def f(x):\n<<<START>>>\n    y = x + 1\n<<<END>>>\n    return y");
  });

  it("takes the code out of a fence and drops trailing whitespace", () => {
    const t = { from: 0, to: 5, insert: false };
    expect(replacementFrom("Sure:\n```python\n    z = x + 1\n```\n", t, "x")).toBe("    z = x + 1");
    expect(replacementFrom("<<<START>>>\nabc\n<<<END>>>\n", t, "x")).toBe("abc");
  });

  it("starts inserted code on a new line after a non-blank line", () => {
    expect(replacementFrom("```\nprint(1)\n```", { from: 9, to: 9, insert: true }, "")).toBe("\nprint(1)");
  });
});
