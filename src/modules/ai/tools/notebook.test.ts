import { expect, it, vi } from "vitest";
vi.mock("../lib/native", () => ({ native: {} }));
vi.mock("@/modules/terminal/lib/useTerminalSession", () => ({ whenSessionReady: async () => {}, writeToSession: () => true }));
import { emptyNotebook, parseNotebook, serializeNotebook } from "@/modules/notebook/model";
import { keyBytes } from "./interactive";
import { editCells, outputText } from "./notebook";

it("cells are added, replaced and removed, and stale output goes", () => {
  const nb = emptyNotebook();
  nb.cells = [];
  expect(editCells(nb, { action: "insert", index: 0, source: "x = 1" })).toBeNull();
  expect(editCells(nb, { action: "insert", index: 0, type: "markdown", source: "# T" })).toBeNull();
  nb.cells[1].outputs = [{ output_type: "stream", name: "stdout", text: "old" }];
  expect(editCells(nb, { action: "replace", index: 1, source: "x = 2" })).toBeNull();
  const back = parseNotebook(serializeNotebook(nb));
  expect(back.cells.map((c) => [c.cell_type, c.source, c.outputs.length])).toEqual([["markdown", "# T", 0], ["code", "x = 2", 0]]);
  expect(editCells(nb, { action: "delete", index: 5 })).toMatch(/no cell 5; the notebook has 2/);
  expect(editCells(nb, { action: "replace", index: 0 })).toMatch(/source/);
  expect(editCells(nb, { action: "delete", index: 0 })).toBeNull();
  expect(nb.cells).toHaveLength(1);
});

it("output reads as text, pictures by their type", () => {
  expect(outputText([{ output_type: "stream", name: "stdout", text: "\x1b[31mred\x1b[0m" }, { output_type: "display_data", data: { "image/png": "AAAA", "text/plain": ["<Fig", "ure>"] }, metadata: {} }, { output_type: "error", ename: "E", evalue: "bad", traceback: [] }])).toBe("red\n[image/png] <Figure>\nE: bad");
});

it("keys by name", () => {
  expect([keyBytes("enter"), keyBytes("Ctrl+C"), keyBytes("up"), keyBytes("q"), keyBytes("hyper")]).toEqual(["\r", "\x03", "\x1b[A", "q", null]);
});
