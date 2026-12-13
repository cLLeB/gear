import { describe, expect, it } from "vitest";
import { samePath } from "./samePath";

describe("samePath", () => {
  it("treats either slash as the same on Windows paths, ignoring case", () => {
    expect(samePath("C:\\w\\src\\sum.py", "C:/w/src/sum.py")).toBe(true);
    expect(samePath("c:/W/src/Sum.py", "C:\\w\\src\\sum.py")).toBe(true);
    expect(samePath("\\\\server\\share\\a.py", "//server/share/a.py")).toBe(true);
  });

  it("keeps case on POSIX paths, which are case-sensitive", () => {
    expect(samePath("/home/me/a.py", "/home/me/a.py")).toBe(true);
    expect(samePath("/home/me/A.py", "/home/me/a.py")).toBe(false);
    expect(samePath("/home/me/a.py", "/home/me/b.py")).toBe(false);
  });
});
