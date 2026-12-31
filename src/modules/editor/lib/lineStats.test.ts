import { describe, expect, it } from "vitest";
import { lineStats } from "./lineStats";

describe("lineStats", () => {
  it("counts re-indented lines as changed on both sides", () => {
    const a = "a, b = map(int, input().split())\nprint(a + b)\n";
    const b = 'def main():\n    a, b = map(int, input().split())\n    print(a + b)\n\n\nif __name__ == "__main__":\n    main()\n';
    expect(lineStats(a, b)).toEqual({ added: 7, removed: 2 });
  });

  it("counts whole inserted or deleted lines on one side only", () => {
    expect(lineStats("a\nb\n", "a\nx\nb\n")).toEqual({ added: 1, removed: 0 });
    expect(lineStats("a\nx\nb\n", "a\nb\n")).toEqual({ added: 0, removed: 1 });
  });

  it("counts an edited line once each way", () => {
    expect(lineStats("let x = 1;\n", "let x = 2;\n")).toEqual({ added: 1, removed: 1 });
    expect(lineStats("same\n", "same\n")).toEqual({ added: 0, removed: 0 });
  });

  it("handles a new file", () => {
    expect(lineStats("", "a\nb\n")).toEqual({ added: 2, removed: 0 });
    // Without a newline at the end, as agents often write them.
    expect(lineStats("", "hi")).toEqual({ added: 1, removed: 0 });
    expect(lineStats("", "a\nb")).toEqual({ added: 2, removed: 0 });
  });

  it("handles a file emptied", () => {
    expect(lineStats("a\nb", "")).toEqual({ added: 0, removed: 2 });
    expect(lineStats("a\n", "")).toEqual({ added: 0, removed: 1 });
  });
});
