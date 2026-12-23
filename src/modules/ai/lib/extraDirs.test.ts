import { beforeEach, expect, it, vi } from "vitest";
const kept = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) });
const { extraDirsOf, placeFrom, setExtraDirs } = await import("./extraDirs");
const { setOrigins } = await import("./isolated");
const { needsApproval, usePermissions } = await import("./permissions");

beforeEach(() => kept.clear());

it("turns what is typed into a path", () => {
  expect(placeFrom("../api", "C:/w/app", "C:/Users/a")).toBe("C:/w/api");
  expect(placeFrom("~/x", "/w", "/home/a")).toBe("/home/a/x");
  expect(placeFrom('"D:\\Code\\lib"', "C:/w", "")).toBe("D:/Code/lib");
  expect(placeFrom("/srv/./x/../y", "/w", "")).toBe("/srv/y");
});

it("lets edits through there, also from a copy of the project, and only while listed", () => {
  usePermissions.getState().setMode("edits");
  const ask = (path: string, root = "C:/w/app") => needsApproval("edit", { path }, { root, resolve: (p) => p, planning: false });
  expect(ask("C:/w/api/a.ts")).toBe(true);
  setExtraDirs("C:\\w\\app", ["C:/w/api"]);
  expect(ask("C:/w/api/a.ts")).toBe(false);
  expect(ask("C:/w/api2/a.ts")).toBe(true);
  setOrigins([{ root: "C:/h/.gear/worktrees/1", copy: { repo: "C:/w/app" } }]);
  expect(ask("C:/w/api/a.ts", "C:/h/.gear/worktrees/1")).toBe(false);
  setExtraDirs("C:/w/app", []);
  expect(extraDirsOf("C:/w/app")).toEqual([]);
  expect(ask("C:/w/api/a.ts")).toBe(true);
});
