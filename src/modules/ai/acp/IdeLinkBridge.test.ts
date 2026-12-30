import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("./ideServer", () => ({
  answerMcp: vi.fn(async (env: { method: string }) => (env.method === "tools/list" ? { result: { tools: [{ name: "diagnostics" }] } } : { error: { code: -32601, message: "no" } })),
}));

import { answerIdeMessage } from "./IdeLinkBridge";

describe("Claude Code's IDE link", () => {
  it("answers requests with their id", async () => {
    const reply = JSON.parse((await answerIdeMessage(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }), "C:/w"))!);
    expect(reply).toMatchObject({ jsonrpc: "2.0", id: 7 });
    // Gear's tools, and the diff view Claude Code opens edits in.
    expect(reply.result.tools.map((t: { name: string }) => t.name)).toEqual(["diagnostics", "openDiff", "close_tab", "closeAllDiffTabs"]);
    const err = JSON.parse((await answerIdeMessage(JSON.stringify({ jsonrpc: "2.0", id: "x", method: "nope" }), null))!);
    expect(err).toEqual({ jsonrpc: "2.0", id: "x", error: { code: -32601, message: "no" } });
  });

  it("lets notifications and junk go", async () => {
    expect(await answerIdeMessage(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), null)).toBeNull();
    expect(await answerIdeMessage("not json", null)).toBeNull();
  });
});

describe("getDiagnostics for Claude Code", () => {
  it("gives problems in VS Code's shape, for one file or all", async () => {
    const { diagnosticsFor } = await import("./IdeLinkBridge");
    const files = [
      { path: "C:/w/src/a.ts", problems: [{ line: 3, column: 5, severity: "error", message: "x is not defined", source: "ts" }] },
      { path: "C:/w/src/b.ts", problems: [{ line: 1, column: 1, severity: "hint", message: "unused", source: "rules" }] },
    ];
    expect(diagnosticsFor(files)).toHaveLength(2);
    expect(diagnosticsFor(files, "file:///C:/w/src/a.ts")).toEqual([
      { uri: "file:///C:/w/src/a.ts", diagnostics: [{ message: "x is not defined", severity: "Error", source: "ts", range: { start: { line: 2, character: 4 }, end: { line: 2, character: 4 } } }] },
    ]);
    expect(diagnosticsFor(files, "file://C:/w/src/a.ts")).toHaveLength(1);
  });
});

describe("the selection, for Claude Code", () => {
  it("says which file and what is selected, lines from 0", async () => {
    const { selectionNotice } = await import("./IdeLinkBridge");
    const text = "one\ntwo\nthree";
    const lineAt = (p: number) => (p < 4 ? { number: 1, from: 0 } : p < 8 ? { number: 2, from: 4 } : { number: 3, from: 8 });
    const ed = { path: "C:/w/a.ts", view: { state: { selection: { main: { from: 4, to: 7 } }, doc: { lineAt }, sliceDoc: (a: number, b: number) => text.slice(a, b) } } };
    const n = JSON.parse(selectionNotice(ed)!);
    expect(n.method).toBe("selection_changed");
    expect(n.params).toMatchObject({ text: "two", selection: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 }, isEmpty: false } });
    expect(n.params.filePath).toMatch(/a\.ts$/);
    expect(selectionNotice(null)).toBeNull();
  });
});
