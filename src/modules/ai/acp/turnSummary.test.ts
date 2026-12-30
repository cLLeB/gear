import { describe, expect, it } from "vitest";
import type { Item, ToolItem } from "./protocol";
import { duration, summarizeTurn, summaryText } from "./turnSummary";

const tool = (title: string, toolKind: ToolItem["toolKind"], status: ToolItem["status"] = "completed", path?: string): Item => ({
  kind: "tool",
  id: title,
  title,
  toolKind,
  status,
  diffs: path ? [{ type: "diff", path, oldText: "a", newText: "b" }] : [],
  text: "",
  locations: path ? [{ path }] : [],
});

describe("turn summary", () => {
  it("counts commands, failures, edited files and commits", () => {
    const items: Item[] = [
      { kind: "user", text: "build it", took: 23 * 60_000 },
      tool("npm test", "execute", "failed"),
      tool("Edit src/a.ts", "edit", "completed", "C:\\w\\src\\a.ts"),
      tool("Edit src/a.ts", "edit", "completed", "C:/w/src/a.ts"),
      tool("Write src/b.ts", "edit", "completed", "C:/w/src/b.ts"),
      tool("npm test", "execute"),
      tool('git add -A && git commit -q -m "feat: x"', "execute"),
      { kind: "agent", text: "Done." },
    ];
    const s = summarizeTurn(items, items.length - 1);
    expect(s).toEqual({ ms: 23 * 60_000, commands: 3, failed: 1, files: 2, commits: 1 });
    expect(summaryText(s!)).toBe("Worked 23m · 3 commands, 1 failed · 2 files edited · 1 commit");
  });

  it("stays quiet for a short turn", () => {
    const items: Item[] = [{ kind: "user", text: "hi", took: 4000 }, tool("Read a.ts", "read"), { kind: "agent", text: "Hello" }];
    expect(summarizeTurn(items, 2)).toBeNull();
  });

  it("writes durations short", () => {
    expect(duration(45_000)).toBe("45s");
    expect(duration(65 * 60_000)).toBe("1h 5m");
  });
});
