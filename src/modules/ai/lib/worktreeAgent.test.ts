// Against real git repositories in a temporary folder.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ home: "", yes: true, sessions: [] as Record<string, unknown>[], toasts: [] as string[], ran: [] as string[] }));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => h.home }));
vi.mock("sonner", () => ({ toast: Object.assign(() => {}, Object.fromEntries(["info", "error", "success", "warning", "loading", "dismiss"].map((k) => [k, (t: string, o?: { description?: string }) => h.toasts.push(`${k}: ${t} ${o?.description ?? ""}`)]))) }));
vi.mock("@/modules/compare/CompareDialog", () => ({ openCompare: vi.fn() }));
vi.mock("@/modules/quick-pick", () => ({ confirmPick: async () => h.yes, quickPick: vi.fn() }));
vi.mock("@/modules/workspace", () => ({ currentWorkspaceEnv: () => ({ kind: "local" }) }));
vi.mock("@/modules/git-actions/gitCli", () => ({
  git: async (cwd: string, args: string[]) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" });
    return { ok: r.status === 0, stdout: r.stdout, stderr: r.stderr };
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (name: string, a: Record<string, unknown>) => {
    if (name === "fs_delete") rmSync(a.path as string, { recursive: true });
    if (name === "fs_copy") for (const s of a.sources as string[]) cpSync(s, join(a.destDir as string, s.split("/").pop() as string));
    if (name === "hook_run") {
      h.ran.push(a.command as string);
      return { exit_code: 0, stdout: "", stderr: "" };
    }
  },
}));
vi.mock("./native", () => ({
  native: {
    createDir: async (p: string) => void mkdirSync(p, { recursive: true }),
    readFile: async (p: string) => ({ kind: "text", content: readFileSync(p, "utf8") }),
    readDirAll: async (p: string) => (existsSync(p) ? [] : Promise.reject(new Error("no"))),
  },
}));
vi.mock("../store/runsStore", () => ({ isBusyRun: () => false }));
vi.mock("../store/chatStore", () => ({
  useChatStore: { getState: () => ({ sessions: h.sessions, stopSession: () => {}, patchSession: (id: string, p: object) => Object.assign(h.sessions.find((s) => s.id === id)!, p) }) },
}));

// Git starts slowly on Windows.
vi.setConfig({ testTimeout: 60_000 });

import { isCopyPath, originOf, setOrigins } from "./isolated";
import { bringOver, changesIn, copyOf, makeCopy, parseNumstat, removeCopy, setupCommands, slugOf } from "./worktreeAgent";

const dirs: string[] = [];
let repo = "";
const slash = (p: string) => p.replace(/\\/g, "/");
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
const text = (p: string) => readFileSync(p, "utf8").replace(/\r/g, "");

beforeEach(() => {
  const base = mkdtempSync(join(tmpdir(), "gear-wt-"));
  dirs.push(base);
  h.home = slash(join(base, "home"));
  repo = slash(join(base, "repo"));
  mkdirSync(`${repo}/pkg`, { recursive: true });
  sh(repo, "init", "-q");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@t"], ["core.autocrlf", "false"]]) sh(repo, "config", k, v);
  writeFileSync(`${repo}/a.txt`, "one\ntwo\nthree\n");
  writeFileSync(`${repo}/pkg/b.txt`, "b\n");
  writeFileSync(`${repo}/.gitignore`, ".env\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "first");
  h.sessions = [];
  h.toasts = [];
  h.ran = [];
  h.yes = true;
});
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function agent(root = repo) {
  const place = await makeCopy(root, "Fix the Thing!");
  if (!place) throw new Error(h.toasts.join());
  h.sessions.push({ id: "s", title: "Fix the Thing!", ...place });
  setOrigins(h.sessions as never);
  return { root: place.root as string, folder: place.copy!.folder };
}

it("makes a copy, brings its changes over twice, and removes it", async () => {
  writeFileSync(`${repo}/.env`, "SECRET=1");
  writeFileSync(`${repo}/.worktreeinclude`, ".env\n");
  writeFileSync(`${repo}/.gear-settings`, "");
  const { root } = await agent();
  expect(root).toMatch(/\/\.gear\/worktrees\/repo-fix-the-thing-/);
  expect(isCopyPath(`${root}/a.txt`)).toBe(true);
  expect(originOf(root)).toBe(repo);
  expect(readFileSync(`${root}/.env`, "utf8")).toBe("SECRET=1");

  writeFileSync(`${root}/a.txt`, "one\nTWO\nthree\n");
  writeFileSync(`${root}/new file.txt`, "new\n");
  rmSync(`${root}/pkg/b.txt`);
  expect(await changesIn(copyOf("s")!)).toEqual([
    { path: "a.txt", added: 1, removed: 1 },
    { path: "new file.txt", added: 1, removed: 0 },
    { path: "pkg/b.txt", added: 0, removed: 1 },
  ]);
  expect(await bringOver("s")).toBe(true);
  expect(text(`${repo}/a.txt`)).toBe("one\nTWO\nthree\n");
  expect(existsSync(`${repo}/new file.txt`)).toBe(true);
  expect(existsSync(`${repo}/pkg/b.txt`)).toBe(false);
  expect(await changesIn(copyOf("s")!)).toEqual([]);

  writeFileSync(`${root}/a.txt`, "one\nTWO\nTHREE\n");
  expect(await bringOver("s")).toBe(true);
  expect(text(`${repo}/a.txt`)).toBe("one\nTWO\nTHREE\n");

  expect(await removeCopy("s")).toBe(true);
  expect(existsSync(root)).toBe(false);
  expect(sh(repo, "branch", "--list", "gear/*").trim()).toBe("");
});

it("merges with what the user did meanwhile, and shows conflicts", async () => {
  const { root } = await agent();
  writeFileSync(`${root}/a.txt`, "one\ntwo\nthree\nfour\n");
  writeFileSync(`${repo}/pkg/b.txt`, "mine\n");
  expect(await bringOver("s")).toBe(true);
  expect(text(`${repo}/pkg/b.txt`)).toBe("mine\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "second");
  writeFileSync(`${repo}/a.txt`, "one\nmine\nthree\nfour\n");
  sh(repo, "commit", "-qam", "third");
  writeFileSync(`${root}/a.txt`, "one\ntheirs\nthree\nfour\n");
  expect(await bringOver("s")).toBe(true);
  expect(h.toasts.pop()).toMatch(/conflicts/);
  expect(text(`${repo}/a.txt`)).toMatch(/<<<<<<<[\s\S]*mine[\s\S]*theirs/);
});

it("leaves everything alone when the user's own changes are in the way", async () => {
  const { root } = await agent();
  writeFileSync(`${root}/a.txt`, "agent\n");
  writeFileSync(`${repo}/a.txt`, "mine, not committed\n");
  expect(await bringOver("s")).toBe(false);
  expect(text(`${repo}/a.txt`)).toBe("mine, not committed\n");
  expect(await changesIn(copyOf("s")!)).toHaveLength(1);
});

it("asks before work is lost", async () => {
  const { root } = await agent();
  writeFileSync(`${root}/a.txt`, "agent\n");
  h.yes = false;
  expect(await removeCopy("s")).toBe(false);
  expect(existsSync(root)).toBe(true);
});

it("works in the same folder of the copy when one inside the repository is open", async () => {
  const { root, folder } = await agent(`${repo}/pkg`);
  expect(root).toBe(`${folder}/pkg`);
  expect(originOf(root)).toBe(`${repo}/pkg`);
});

it("runs a project's setup commands only after a yes", async () => {
  mkdirSync(`${repo}/.cursor`);
  writeFileSync(`${repo}/.cursor/worktrees.json`, '{"setup-worktree":["npm ci"]}');
  h.yes = false;
  await makeCopy(repo, "x");
  expect(h.ran).toEqual([]);
  h.yes = true;
  await makeCopy(repo, "x");
  expect(h.ran).toEqual(["npm ci"]);
});

it("says why there can't be a copy", async () => {
  const plain = slash(mkdtempSync(join(tmpdir(), "gear-plain-")));
  dirs.push(plain);
  expect(await makeCopy(plain, "x")).toBeNull();
  expect(h.toasts[0]).toMatch(/isn't a git repository/);
});

it("small helpers", () => {
  expect(slugOf("Füx  -- the THING, please, and make it fast today")).toBe("f-x-the-thing-please-and-make-it");
  expect(slugOf("!!!")).toBe("agent");
  expect(setupCommands('{"worktree":{"setup":"npm i"}}', '{"setup-worktree":["x"]}', true)).toEqual(["npm i"]);
  expect(setupCommands(null, '{"setup-worktree-windows":["w"],"setup-worktree":["x"]}', true)).toEqual(["w"]);
  expect(setupCommands("oops", null, false)).toEqual([]);
  expect(parseNumstat("-\t-\tpic.png\0")).toEqual([{ path: "pic.png", added: 0, removed: 0 }]);
});
