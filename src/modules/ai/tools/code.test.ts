import { beforeEach, expect, it, vi } from "vitest";
import type { ToolContext } from "./context";

const fake = vi.hoisted(() => ({
  files: {} as Record<string, string>,
  answer: null as unknown,
  server: true,
  asked: [] as unknown[],
}));
vi.mock("../lib/native", () => ({
  native: {
    canonicalize: async (p: string) => p,
    readFile: async (p: string) => {
      if (!(p in fake.files)) throw new Error("missing");
      return { kind: "text", content: fake.files[p], size: fake.files[p].length };
    },
    writeFile: async (p: string, c: string) => void (fake.files[p] = c),
    grep: async ({ pattern }: { pattern: string }) => {
      const re = new RegExp(pattern.startsWith("\\b") ? pattern : "function|const \\w+ =");
      return { hits: Object.entries(fake.files).flatMap(([path, t]) => t.split("\n").flatMap((text, i) => (re.test(text) ? [{ path, rel: path, line: i + 1, text }] : []))), truncated: false, files_scanned: 1 };
    },
  },
}));
vi.mock("@/modules/lsp/lib/sessionManager", () => ({
  serverIsUp: () => fake.server,
  withServersOf: async (_p: unknown, _s: unknown, run: (c: unknown) => unknown) =>
    fake.server
      ? [await run({ ask: async (...a: unknown[]) => (fake.asked.push(a), fake.answer), documentSymbols: async () => fake.answer, freshDiagnostics: async () => fake.answer })]
      : [],
}));
vi.mock("@/modules/editor/lib/activeEditor", () => ({ editorViewForPath: () => null, editorFile: () => null }));

import { buildCodeTools, diagnosticLines, errorsAfterEdit, hoverText, outline, placeOf } from "./code";

const ctx = { getCwd: () => "/w", getWorkspaceRoot: () => "/w", planning: () => false, readCache: new Map([["/w/a.ts", { size: 1, hash: 1 }]]) } as unknown as ToolContext;
const tools = buildCodeTools(ctx);
const call = (t: { execute?: unknown }, input: unknown) => (t.execute as (i: unknown, o: unknown) => Promise<Record<string, unknown>>)(input, {});
const at = (line: number, a: number, b: number) => ({ start: { line, character: a }, end: { line, character: b } });

beforeEach(() => {
  fake.files = { "/w/a.ts": "export function add(a: number) {\n  return a;\n}\n", "/w/b.ts": 'import { add } from "./a";\nadd(1);\n' };
  fake.server = true;
  fake.asked = [];
  fake.answer = null;
});

it("finds a name as a whole word, near the line given", () => {
  const text = "addAll();\nadd(1); add(2);\n$add();";
  expect(placeOf(text, "add")).toEqual({ line: 1, character: 0 });
  expect(placeOf(text, "add", 1)).toEqual({ line: 1, character: 0 });
  expect(placeOf(text, "$add", 3)).toEqual({ line: 2, character: 0 });
  expect(placeOf(text, "missing")).toBeNull();
});

it("shows where a name is used, with the line's text", async () => {
  fake.answer = [{ uri: "file:///w/a.ts", range: at(0, 16, 19) }, { uri: "file:///w/b.ts", range: at(1, 0, 3) }];
  const r = await call(tools.code_lookup, { kind: "references", path: "b.ts", symbol: "add", line: 2 });
  expect(r.places).toEqual(["a.ts:1: export function add(a: number) {", "b.ts:2: add(1);"]);
  expect(fake.asked[0]).toEqual(["textDocument/references", "file:///w/b.ts", { line: 1, character: 0 }]);
});

it("falls back to a search without a server, and says so", async () => {
  fake.server = false;
  const r = await call(tools.code_lookup, { kind: "references", path: "b.ts", symbol: "add" });
  expect(r.places).toHaveLength(3);
  expect(r.note).toMatch(/No language server.*text search/);
  expect((await call(tools.code_lookup, { kind: "find", symbol: "add" })).places).toEqual(["a.ts:1: export function add(a: number) {"]);
  expect((await call(tools.rename_symbol, { path: "a.ts", symbol: "add", new_name: "sum" })).error).toMatch(/No language server/);
});

it("renames in every file and forgets what was read", async () => {
  fake.answer = { changes: { "file:///w/a.ts": [{ range: at(0, 16, 19), newText: "sum" }], "file:///w/b.ts": [{ range: at(0, 9, 12), newText: "sum" }, { range: at(1, 0, 3), newText: "sum" }] } };
  const r = await call(tools.rename_symbol, { path: "a.ts", symbol: "add", new_name: "sum" });
  expect(r).toMatchObject({ ok: true, files: ["a.ts (1)", "b.ts (2)"] });
  expect(fake.files["/w/b.ts"]).toBe('import { sum } from "./a";\nsum(1);\n');
  expect(ctx.readCache.has("/w/a.ts")).toBe(false);
});

it("a rename that can't be done everywhere changes nothing", async () => {
  const before = { ...fake.files };
  fake.answer = { changes: { "file:///w/a.ts": [{ range: at(0, 16, 19), newText: "sum" }], "file:///w/.env": [{ range: at(0, 0, 1), newText: "sum" }] } };
  expect((await call(tools.rename_symbol, { path: "a.ts", symbol: "add", new_name: "sum" })).error).toMatch(/Nothing was changed/);
  expect(fake.files).toEqual(before);
});

it("errors come worst first, and only errors after an edit", async () => {
  const list = [{ range: at(4, 0, 1), message: "unused", severity: 2 }, { range: at(1, 2, 3), message: "bad type", severity: 1, code: 2322 }];
  expect(diagnosticLines(list)).toEqual(["2:3 error 2322: bad type", "5:1 warning: unused"]);
  fake.answer = list;
  expect(await errorsAfterEdit("/w/a.ts")).toEqual(["2:3 error 2322: bad type"]);
  fake.server = false;
  expect(await errorsAfterEdit("/w/a.ts")).toBeNull();
});

it("outlines and hovers read as text", () => {
  expect(outline([{ name: "A", kind: 5, selectionRange: at(0, 6, 7), children: [{ name: "go", kind: 6, selectionRange: at(1, 2, 4) }, { name: "tmp", kind: 13 }] }] as never)).toEqual(["class A :1", "  method go :2"]);
  expect(hoverText({ contents: [{ language: "ts", value: "const a: 1" }, "docs"] })).toBe("const a: 1\n\ndocs");
  expect(hoverText(null)).toBe("");
});
