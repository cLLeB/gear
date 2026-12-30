import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { pickPython } from "./store";

describe("the Python the debugger runs", () => {
  it("passes over the Microsoft Store placeholder while a real Python is there", () => {
    expect(
      pickPython([
        ["python", "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe"],
        ["py", "C:\\Users\\me\\AppData\\Local\\Programs\\Python\\Launcher\\py.exe"],
        ["python3", "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\python3.exe"],
      ]),
    ).toBe("py");
    expect(pickPython([["python", "C:\\Python312\\python.exe"], ["python3", "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\python3.exe"]])).toBe("python");
  });

  it("uses what there is", () => {
    expect(pickPython([["python3", "/usr/bin/python3"], ["python", null]])).toBe("python3");
    expect(pickPython([["python", "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe"]])).toBe("python");
    expect(pickPython([["python", null]])).toBeNull();
  });
});
