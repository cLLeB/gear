import { beforeEach, expect, it, vi } from "vitest";
const disk = vi.hoisted(() => ({ files: {} as Record<string, string> }));
vi.mock("./native", () => ({
  native: {
    readFile: async (p: string) => {
      const content = disk.files[p.replace(/\\/g, "/")];
      if (content === undefined) throw new Error("none");
      return { kind: "text", content, size: content.length };
    },
    readDirAll: async (dir: string) => {
      const names = new Map<string, string>();
      for (const f of Object.keys(disk.files)) if (f.startsWith(`${dir}/`)) {
        const rest = f.slice(dir.length + 1).split("/");
        names.set(rest[0], rest.length > 1 ? "dir" : "file");
      }
      return [...names].map(([name, kind]) => ({ name, kind }));
    },
  },
}));
import { appliesTo, forgetFileRules, loadFileRules, rulesToOpen, toRule } from "./fileRules";
import { rulesFor } from "./nestedRules";

beforeEach(forgetFileRules);

it("reads each tool's own way of saying when", () => {
  expect(toRule(".cursor/rules/a.mdc", "---\nglobs: **/*.{ts,tsx},docs/**\nalwaysApply: false\n---\nUse tabs")).toMatchObject({ globs: ["**/*.{ts,tsx}", "docs/**"], always: false });
  expect(toRule(".cursor/rules/b.mdc", "---\nalwaysApply: true\n---\nX")?.always).toBe(true);
  expect(toRule(".cursor/rules/c.mdc", "---\nalwaysApply: false\n---\nX")).toBeNull();
  expect(toRule(".github/instructions/py.instructions.md", '---\napplyTo: "**/*.py"\n---\nX')?.globs).toEqual(["**/*.py"]);
  expect(toRule(".github/instructions/all.instructions.md", '---\napplyTo: "**"\n---\nX')?.always).toBe(true);
  expect(toRule(".claude/rules/api.md", "---\npaths:\n  - src/api/**\n---\nX")?.globs).toEqual(["src/api/**"]);
  expect(toRule(".claude/rules/plain.md", "X")?.always).toBe(true);
  expect(toRule(".windsurf/rules/t.md", "---\ntrigger: glob\nglobs: *.sql\n---\nX")?.globs).toEqual(["*.sql"]);
});

it("matches names at any depth and folders below", () => {
  const r = (g: string) => toRule(".gear/rules/x.md", `---\nglobs: ${g}\n---\nX`)!;
  expect(appliesTo(r("*.sql"), "db/a/q.sql")).toBe(true);
  expect(appliesTo(r("**/*.{ts,tsx}"), "src/a.tsx")).toBe(true);
  expect(appliesTo(r("src/api/**"), "src/api/x/y.go")).toBe(true);
  expect(appliesTo(r("src/api/**"), "src/web/y.go")).toBe(false);
});

it("gives a rule with the first file it is about, and once", async () => {
  disk.files = { "/w/.cursor/rules/sql.mdc": "---\nglobs: *.sql\n---\nNo SELECT *", "/w/.gear/rules/db/when.md": "---\ndescription: Changing the schema\n---\nWrite a migration" };
  const seen = new Set<string>();
  expect(await rulesFor("/w", "/w/a.ts", seen)).toEqual([]);
  expect(await rulesFor("/w", "/w/db/q.sql", seen)).toEqual([{ file: ".cursor/rules/sql.mdc", rules: "No SELECT *" }]);
  expect(await rulesFor("/w", "/w/db/r.sql", seen)).toEqual([]);
  expect(rulesToOpen(await loadFileRules("/w"))).toContain("- .gear/rules/db/when.md: Changing the schema");
});
