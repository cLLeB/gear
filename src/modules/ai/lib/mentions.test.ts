import { expect, it, vi } from "vitest";

vi.mock("./attachSources", () => ({ tail: (s: string) => s, editorProblems: vi.fn(), lastTerminalOutput: vi.fn(), runPanelOutput: vi.fn(), uncommittedDiff: vi.fn() }));
const git = vi.fn();
vi.mock("@/modules/git-actions/gitCli", () => ({ currentRepoRoot: async () => "/w", git: (...a: unknown[]) => git(...a) }));
const fetchMock = vi.fn();
vi.mock("./proxyFetch", () => ({ proxyFetch: (...a: unknown[]) => fetchMock(...a) }));

import { branchDiff, foldersOf, matchMentions } from "./mentions";

const files = ["src/app/App.tsx", "src/app/ui/Button.tsx", "docs/readme.md", "package.json"];
const ids = (q: string) => matchMentions(q, files).map((m) => m.id);

it("offers context first, then folders by name", () => {
  expect(ids("")).toEqual(["terminal", "problems", "changes", "branch", "run"]);
  expect(ids("ter")).toEqual(["terminal"]);
  expect(ids("diff")).toEqual(["changes", "branch"]);
  expect(ids("app")).toEqual(["folder:src/app"]);
  expect(ids("src/app/")).toEqual(["folder:src/app", "folder:src/app/ui"]);
  expect(foldersOf(files)).toEqual(["docs", "src", "src/app", "src/app/ui"]);
});

it("lists a folder's files", async () => {
  const m = matchMentions("app", files)[0];
  expect(m.detail).toBe("src · 2 files");
  expect(await m.get()).toMatchObject({ name: "src/app/", text: expect.stringContaining("src/app/ui/Button.tsx") });
});

it("reads a page from a pasted address", async () => {
  expect(ids("https://x")).not.toContain("web:https://x");
  fetchMock.mockResolvedValueOnce(new Response("<title>Docs</title><p>Hi</p>", { headers: { "content-type": "text/html" } }));
  const m = matchMentions("https://x.test/a", files);
  expect(m).toHaveLength(1);
  expect(await m[0].get()).toEqual({ name: "Docs", text: "https://x.test/a\n\nHi" });
});

it("compares the branch with where it left the default branch", async () => {
  git.mockImplementation(async (_r: string, a: string[]) => (a[0] === "symbolic-ref" ? { ok: true, stdout: "origin/trunk\n" } : a[0] === "merge-base" ? { ok: a[1] === "origin/trunk", stdout: "abc\n" } : { ok: true, stdout: `diff ${a[1]}` }));
  expect(await branchDiff()).toEqual({ name: "branch diff vs trunk", text: "diff abc" });
});
