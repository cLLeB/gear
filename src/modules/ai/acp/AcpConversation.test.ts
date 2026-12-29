import { describe, expect, it } from "vitest";
import { diffLines, projectPath } from "./AcpConversation";

describe("agent diff view", () => {
  it("shows only the changed lines with a little context", () => {
    const old = ["a", "b", "c", "d", "e", "f"].join("\n");
    const next = ["a", "b", "c", "X", "e", "f"].join("\n");
    expect(diffLines(old, next)).toEqual([
      { sign: " ", text: "b" },
      { sign: " ", text: "c" },
      { sign: "-", text: "d" },
      { sign: "+", text: "X" },
      { sign: " ", text: "e" },
      { sign: " ", text: "f" },
    ]);
  });

  it("names a file by its place in the project", () => {
    expect(projectPath("C:\\Users\\me\\proj\\src\\a.ts", "C:/Users/me/proj")).toBe("src/a.ts");
    expect(projectPath("c:/users/me/proj/a.ts", "C:\\Users\\me\\proj\\")).toBe("a.ts");
    expect(projectPath("D:\\other\\b.ts", "C:/Users/me/proj")).toBe("D:\\other\\b.ts");
    expect(projectPath("src/a.ts", null)).toBe("src/a.ts");
  });

  it("treats a missing old text as a new file", () => {
    expect(diffLines(null, "x\ny")).toEqual([
      { sign: "+", text: "x" },
      { sign: "+", text: "y" },
    ]);
  });
});
