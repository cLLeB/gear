import { expect, it, vi } from "vitest";

const files: Record<string, string> = { "C:/w/api/AGENTS.md": "Use Go.", "C:/w/api/db/CLAUDE.md": "No ORMs.", "C:/w/AGENTS.md": "root" };
const reads = vi.fn();
vi.mock("./native", () => ({
  native: {
    readDirAll: async () => [],
    readFile: async (p: string) => {
      reads(p);
      if (!(p in files)) throw new Error("ENOENT");
      return { kind: "text", content: files[p] };
    },
  },
}));

import { foldersBetween, rulesFor } from "./nestedRules";

it("gives each folder's rules once, outermost first, without the root's", async () => {
  expect(foldersBetween("C:\\w", "C:\\w\\api\\db\\q.go")).toEqual(["C:/w/api", "C:/w/api/db"]);
  expect(foldersBetween("/w", "/other/x")).toEqual([]);
  const seen = new Set<string>();
  expect(await rulesFor("C:\\w", "C:\\w\\api\\db\\q.go", seen)).toEqual([
    { file: "C:/w/api/AGENTS.md", rules: "Use Go." },
    { file: "C:/w/api/db/CLAUDE.md", rules: "No ORMs." },
  ]);
  reads.mockClear();
  expect(await rulesFor("C:\\w", "C:\\w\\api\\db\\other.go", seen)).toEqual([]);
  expect(await rulesFor("C:\\w", "C:\\w\\node_modules\\p\\i.js", seen)).toEqual([]);
  expect(reads).not.toHaveBeenCalled();
});
