import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async (..._args: unknown[]) => undefined);
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@/modules/workspace", () => ({ currentWorkspaceEnv: () => ({ kind: "local" }) }));
vi.mock("@/lib/launchDir", () => ({ getLaunchDir: () => "/w" }));

import { claim, filesSince, hasChangesSince, noteBefore, resetCheckpoints, restoreTo, startTurn } from "./checkpoints";

describe("AI checkpoints", () => {
  beforeEach(() => {
    resetCheckpoints();
    invoke.mockClear();
  });

  it("keeps a file's content from before the first change in each turn", () => {
    const t1 = startTurn();
    noteBefore("C:\\w\\a.py", "v1");
    noteBefore("C:/w/a.py", "v2"); // same file, later in the turn: ignored
    const t2 = startTurn();
    noteBefore("C:/w/a.py", "v2");
    noteBefore("C:/w/new.py", null);
    expect(filesSince(t1).map((f) => f.content)).toEqual(["v1", null]);
    expect(filesSince(t2).map((f) => [f.path, f.content])).toEqual([
      ["C:/w/a.py", "v2"],
      ["C:/w/new.py", null],
    ]);
  });

  it("claims a path once per turn", () => {
    startTurn();
    expect(claim("C:/w/a.py")).toBe(true);
    expect(claim("c:\\w\\A.py")).toBe(false);
    startTurn();
    expect(claim("C:/w/a.py")).toBe(true);
  });

  it("restores files, deletes created ones, and forgets the undone turns", async () => {
    const t1 = startTurn();
    noteBefore("/w/a.py", "old");
    noteBefore("/w/new.py", null);
    expect(hasChangesSince(t1)).toBe(true);
    expect(await restoreTo(t1)).toBe(2);
    expect(invoke).toHaveBeenCalledWith("fs_write_file", expect.objectContaining({ path: "/w/a.py", content: "old" }));
    expect(invoke).toHaveBeenCalledWith("fs_delete", expect.objectContaining({ path: "/w/new.py" }));
    expect(hasChangesSince(t1)).toBe(false);
  });
});
