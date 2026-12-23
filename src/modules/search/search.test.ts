import { describe, expect, it, vi } from "vitest";

vi.mock("@/modules/ai/lib/native", () => ({ native: {} }));
vi.mock("@/modules/lsp/lib/workspaceEdit", () => ({ applyEditQuietly: vi.fn() }));
const { withUnsaved } = await import("./search");
const { buildQuery } = await import("./query");

const q = buildQuery({ text: "foo", matchCase: false, wholeWord: false, regex: false }) as Exclude<ReturnType<typeof buildQuery>, null | { error: string }>;
const res = { hits: [{ path: "C:/p/a.ts", rel: "a.ts", line: 1, text: "foo" }, { path: "C:/p/b.ts", rel: "b.ts", line: 1, text: "foo" }], truncated: false, files_scanned: 2 };

describe("withUnsaved", () => {
  it("reads files with unsaved edits from the editor", () => {
    const out = withUnsaved(res, [{ path: "c:\\p\\a.ts", text: "x\nFoo foo\nfoo" }], "C:/p", q, []);
    expect(out.hits.map((h) => `${h.rel}:${h.line}`)).toEqual(["b.ts:1", "a.ts:2", "a.ts:3"]);
  });

  it("keeps files outside the folder or the filters out", () => {
    expect(withUnsaved(res, [{ path: "C:/other/a.ts", text: "foo" }], "C:/p", q, []).hits).toBe(res.hits);
    expect(withUnsaved(res, [{ path: "C:/p/c.md", text: "foo" }], "C:/p", q, ["!*.md"]).hits).toHaveLength(2);
  });
});
