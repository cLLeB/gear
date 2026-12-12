import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRunArgs, setRunArgs, withArgs } from "./runArgs";

const memory = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
  removeItem: (k: string) => void memory.delete(k),
  clear: () => memory.clear(),
});

describe("run arguments", () => {
  beforeEach(() => localStorage.clear());

  it("remembers arguments per file, whatever the path spelling", () => {
    setRunArgs("C:\\w\\a.py", "  --n 3 ");
    expect(getRunArgs("c:/w/a.py")).toBe("--n 3");
    expect(getRunArgs("C:/w/b.py")).toBe("");
  });

  it("forgets them when cleared", () => {
    setRunArgs("/w/a.py", "x");
    setRunArgs("/w/a.py", "   ");
    expect(getRunArgs("/w/a.py")).toBe("");
  });

  it("survives unreadable storage", () => {
    localStorage.setItem("gear.run.args", "{not json");
    expect(getRunArgs("/w/a.py")).toBe("");
  });

  it("puts arguments after the run step of a chain", () => {
    expect(withArgs("gcc a.c -o ./a && ./a", "1 2")).toBe("gcc a.c -o ./a && ./a 1 2");
    expect(withArgs("python a.py", "")).toBe("python a.py");
  });
});
