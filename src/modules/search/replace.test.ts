import { describe, expect, it } from "vitest";
import { applyChanges, toChanges } from "@/modules/lsp/lib/workspaceEdit";
import { buildQuery, globsFor, matchesGlobs, type SearchOptions } from "./query";
import { fileEdits, likeMatch, lineMatches, type Replacement } from "./replace";

const how = (text: string, template: string, o: Partial<SearchOptions & { preserveCase: boolean }> = {}): Replacement => {
  const q = buildQuery({ text, matchCase: false, wholeWord: false, regex: false, ...o });
  if (!q || "error" in q) throw new Error("bad query");
  return { matcher: q.matcher, regex: o.regex ?? false, template, preserveCase: o.preserveCase ?? false };
};
const becomes = (line: string, r: Replacement) => {
  let out = "";
  let at = 0;
  for (const m of lineMatches(line, r)) {
    out += line.slice(at, m.from) + m.insert;
    at = m.to;
  }
  return out + line.slice(at);
};

describe("lineMatches", () => {
  it("inserts plain text as typed and expands groups in a regex", () => {
    expect(becomes("a.b axb A.B", how("a.b", "$1"))).toBe("$1 axb $1");
    expect(becomes("get_user GET_item", how("get_(\\w+)", "fetch\\u$1", { regex: true }))).toBe("fetchUser fetchItem");
    expect(becomes("id idx uid id", how("id", "key", { wholeWord: true }))).toBe("key idx uid key");
    expect(lineMatches("abc", how("x*", "-", { regex: true }))).toEqual([]);
  });

  it("keeps the case of each match when asked", () => {
    expect(becomes("color Color COLOR", how("color", "shade", { preserveCase: true }))).toBe("shade Shade SHADE");
    expect(likeMatch("123", "abc")).toBe("abc");
    expect(likeMatch("X", "foo")).toBe("Foo");
  });
});

describe("fileEdits", () => {
  const run = (text: string, lines: { line: number; text: string }[], r: Replacement) => {
    const e = fileEdits(text, lines, r);
    return { ...e, text: applyChanges(text, toChanges(text, e.edits)) };
  };

  it("changes only the found lines and keeps the line endings", () => {
    const text = "foo foo\r\nfoo\r\nfoo\r\n";
    expect(run(text, [{ line: 1, text: "foo foo\r" }, { line: 3, text: "foo\r" }], how("foo", "bar"))).toMatchObject({ text: "bar bar\r\nfoo\r\nbar\r\n", count: 3, stale: 0 });
  });

  it("leaves lines alone that changed since the search", () => {
    expect(run("foo\nnew foo\n", [{ line: 1, text: "foo" }, { line: 2, text: "foo" }, { line: 9, text: "foo" }], how("foo", "bar"))).toMatchObject({ text: "bar\nnew foo\n", count: 1, stale: 2 });
  });
});

describe("globs", () => {
  it("matches names anywhere and folders with everything in them", () => {
    const g = globsFor("src, *.{md,txt}", "node_modules, *.test.ts");
    expect(matchesGlobs("src/a/b.ts", g)).toBe(true);
    expect(matchesGlobs("packages/x/src/b.ts", g)).toBe(true);
    expect(matchesGlobs("docs/guide.md", g)).toBe(true);
    expect(matchesGlobs("lib/b.ts", g)).toBe(false);
    expect(matchesGlobs("src/b.test.ts", g)).toBe(false);
    expect(matchesGlobs("src/node_modules/x.ts", g)).toBe(false);
  });

  it("lets everything through without globs", () => {
    expect(globsFor("", " , ")).toEqual([]);
    expect(matchesGlobs("anything", [])).toBe(true);
    expect(matchesGlobs("dist/a.js", globsFor("", "./dist/"))).toBe(false);
  });
});
