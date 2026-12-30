import { describe, expect, it } from "vitest";
import { editTargets, effective, type FileChange, originalFrom, recordWrite, totals } from "./changes";

describe("agent file changes", () => {
  it("keeps the content from before the first write", () => {
    let list: FileChange[] = [];
    list = recordWrite(list, "/w/a.py", "x = 1\n", "x = 2\n");
    list = recordWrite(list, "/w/a.py", "x = 2\n", "x = 3\n");
    expect(list).toEqual([{ path: "/w/a.py", original: "x = 1\n", current: "x = 3\n" }]);
  });

  it("drops files the agent put back the way they were", () => {
    let list = recordWrite([], "/w/a.py", "x = 1\n", "x = 2\n");
    list = recordWrite(list, "/w/a.py", "ignored", "x = 1\n");
    expect(effective(list)).toEqual([]);
  });

  it("counts lines across files, new files included", () => {
    let list = recordWrite([], "/w/a.py", "x = 1\n", "x = 2\n");
    list = recordWrite(list, "/w/new.py", null, "a\nb\n");
    expect(totals(effective(list))).toEqual({ files: 2, added: 3, removed: 1 });
  });
});


describe("edits the agent makes with its own tools", () => {
  it("finds the files from diffs, or from locations of an edit", () => {
    expect(editTargets({ kind: "edit", content: [{ type: "diff", path: "/w/a.py", oldText: "x", newText: "y" }], locations: [{ path: "/w/a.py" }, { path: "/w/b.py" }] })).toEqual([
      { path: "/w/a.py", oldText: "x", newText: "y" },
      { path: "/w/b.py" },
    ]);
    expect(editTargets({ kind: "read", locations: [{ path: "/w/a.py" }] })).toEqual([]);
    // Claude Code's own plans and memory are no change to the project.
    expect(editTargets({ kind: "edit", content: [{ type: "diff", path: "C:\\Users\\me\\.claude\\plans\\p.md", oldText: null, newText: "# Plan" }] })).toEqual([]);
    expect(editTargets({ kind: "edit", locations: [{ path: "/home/me/.claude/projects/x/memory/a.md" }] })).toEqual([]);
    expect(editTargets({ kind: "edit", locations: [{ path: "/w/.claude/settings.json" }] })).toEqual([{ path: "/w/.claude/settings.json" }]);
  });

  it("recovers the original when the snapshot came after the write", () => {
    const t = { path: "/w/a.py", oldText: "a = 1", newText: "# c\na = 1" };
    expect(originalFrom("a = 1\nb\n", t)).toBe("a = 1\nb\n"); // not written yet
    expect(originalFrom("# c\na = 1\nb\n", { path: "/w/a.py", oldText: "x = 0", newText: "x = 9" })).toBe("# c\na = 1\nb\n");
    expect(originalFrom("y = 2\nb\n", { path: "/w/a.py", oldText: "y = 1", newText: "y = 2" })).toBe("y = 1\nb\n"); // already written
  });

  it("treats a file that didn't exist, or only holds the new text, as created", () => {
    expect(originalFrom(null, { path: "/w/n.py", newText: "print('hi')\n" })).toBeNull();
    expect(originalFrom("print('hi')\n", { path: "/w/n.py", oldText: null, newText: "print('hi')\n" })).toBeNull();
  });
});
