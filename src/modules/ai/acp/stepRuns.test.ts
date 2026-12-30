import { describe, expect, it } from "vitest";
import type { Item, ToolItem } from "./protocol";
import { runLabel, stepRuns } from "./stepRuns";

const tool = (id: string, toolKind: ToolItem["toolKind"], extra: Partial<ToolItem> = {}): ToolItem => ({ kind: "tool", id, title: id, toolKind, status: "completed", diffs: [], text: "", locations: [], ...extra });
const none = () => false;

describe("runs of steps the chat folds", () => {
  it("folds three finished steps in a row, with thinking between them", () => {
    const items: Item[] = [{ kind: "user", text: "go" }, tool("a", "execute"), { kind: "thought", text: "hm" }, tool("b", "read"), tool("c", "search"), { kind: "agent", text: "done" }];
    expect(stepRuns(items, none, none).map((r) => [r.start, r.end, r.steps.map((s) => s.id)])).toEqual([[1, 4, ["a", "b", "c"]]]);
  });
  it("leaves short runs, edits and running steps in view", () => {
    const edit = tool("e", "edit", { diffs: [{ type: "diff", path: "a.ts", oldText: "", newText: "x" }] as ToolItem["diffs"] });
    const items: Item[] = [tool("a", "execute"), tool("b", "read"), edit, tool("c", "read"), tool("d", "read"), tool("r", "execute", { status: "in_progress" })];
    expect(stepRuns(items, none, none)).toEqual([]);
  });
  it("passes over a subagent's steps and keeps Task steps that hold some", () => {
    const items: Item[] = [tool("a", "execute"), tool("s1", "read", { parent: "t" }), tool("b", "execute"), tool("c", "execute"), tool("t", "think")];
    const runs = stepRuns(items, (x) => x.kind === "tool" && !!x.parent, (x) => x.id === "t");
    expect(runs.map((r) => r.steps.map((s) => s.id))).toEqual([["a", "b", "c"]]);
  });
});

describe("the folded line", () => {
  it("says what the steps did", () => {
    expect(runLabel([tool("a", "execute"), tool("b", "execute"), tool("c", "read"), tool("d", "search"), tool("e", "search")])).toBe("Ran 2 commands · read a file · searched twice");
    expect(runLabel([tool("a", "fetch"), tool("b", "think"), tool("c", "other")])).toBe("Fetched a page · 2 other steps");
  });
});
