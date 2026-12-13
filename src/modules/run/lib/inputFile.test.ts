import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/platform", () => ({ IS_WINDOWS: true }));

import { inputCandidates, withInputFile } from "./inputFile";

describe("withInputFile", () => {
  it("uses < in POSIX shells and cmd, binding to the run step of a chain", () => {
    expect(withInputFile("python3 sum.py", "sum.1.in", "posix")).toBe("python3 sum.py < sum.1.in");
    expect(withInputFile("gcc a.c -o a && a", "in.txt", "cmd")).toBe("gcc a.c -o a && a < in.txt");
  });

  it("goes through cmd /c from PowerShell", () => {
    expect(withInputFile("..\\.venv\\Scripts\\python.exe sum.py", "sum.1.in", "powershell")).toBe('cmd /c "..\\.venv\\Scripts\\python.exe sum.py < sum.1.in"');
    expect(withInputFile("gcc a.c -o .\\a.exe && .\\a.exe", "tests/1.in", "powershell")).toBe('cmd /c "gcc a.c -o .\\a.exe && .\\a.exe < tests/1.in"');
  });

  it("refuses commands whose quotes PowerShell would mangle on the way to cmd", () => {
    expect(withInputFile('"C:/my env/python.exe" a.py', "a.in", "powershell")).toBeNull();
    expect(withInputFile("python a.py", "my input.txt", "powershell")).toBeNull();
  });
});

describe("inputCandidates", () => {
  it("offers input-looking files, not expected outputs", () => {
    expect(inputCandidates(["sum.py", "sum.10.in", "sum.2.in", "output.txt", "input.txt", "notes.md", "tests/1.in", "expected2.txt"])).toEqual(["input.txt", "sum.2.in", "sum.10.in", "tests/1.in"]);
  });
});
