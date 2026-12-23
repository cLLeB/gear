import { beforeEach, expect, it, vi } from "vitest";
import type { ToolContext } from "./context";

const fs = vi.hoisted(() => ({ files: {} as Record<string, string> }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, a: { path: string; from: string; to: string; content: string }) => {
    const under = (p: string) => Object.keys(fs.files).filter((f) => f === p || f.startsWith(`${p}/`));
    if (cmd === "fs_delete") for (const f of under(a.path)) delete fs.files[f];
    if (cmd === "fs_write_file") fs.files[a.path] = a.content;
    if (cmd === "fs_rename")
      for (const f of under(a.from)) {
        fs.files[a.to + f.slice(a.from.length)] = fs.files[f];
        delete fs.files[f];
      }
  },
}));
vi.mock("../lib/native", () => ({
  native: {
    canonicalize: async (p: string) => p,
    createDir: async () => {},
    readFile: async (p: string) => {
      if (!(p in fs.files)) throw new Error("missing");
      return fs.files[p] === "\0" ? { kind: "binary", size: 1 } : { kind: "text", content: fs.files[p], size: 1 };
    },
    readDirAll: async (dir: string) => {
      const names = new Map<string, "file" | "dir">();
      for (const f of Object.keys(fs.files)) if (f.startsWith(`${dir}/`)) names.set(f.slice(dir.length + 1).split("/")[0], f.slice(dir.length + 1).includes("/") ? "dir" : "file");
      return [...names].map(([name, kind]) => ({ name, kind }));
    },
    glob: async ({ root }: { root: string }) => ({ hits: Object.keys(fs.files).filter((f) => f.startsWith(`${root}/`)).map((path) => ({ path, rel: path })), truncated: false }),
  },
}));
vi.mock("@/modules/lsp/lib/fileMoves", () => ({
  importsNote: (i: { files: string[] }) => (i.files.length ? `Imports updated in ${i.files.length}` : undefined),
  withImports: async (_m: unknown, move: () => Promise<unknown>, before: (p: string, t: string) => void) => {
    before("/w/user.ts", fs.files["/w/user.ts"]);
    fs.files["/w/user.ts"] = "import './lib/new'";
    await move();
    return { imports: { files: ["/w/user.ts"], unsaved: [], problem: null } };
  },
}));

import { resetCheckpoints, restoreTo, startTurn } from "../lib/checkpoints";
import { needsApproval, usePermissions } from "../lib/permissions";
import { buildPathTools } from "./paths";

const ctx = { getCwd: () => "/w", getWorkspaceRoot: () => "/w", planning: () => false, readCache: new Map() } as unknown as ToolContext;
const tools = buildPathTools(ctx);
const call = (t: { execute?: unknown }, input: unknown) => (t.execute as (i: unknown, o: unknown) => Promise<Record<string, unknown>>)(input, {});

beforeEach(() => {
  fs.files = { "/w/src/a.ts": "A", "/w/src/deep/b.ts": "B", "/w/user.ts": "import './src/a'", "/w/logo.png": "\0" };
  resetCheckpoints();
});

it("a moved folder and the imports it changed go back on a restore", async () => {
  const before = { ...fs.files };
  const turn = startTurn();
  expect(await call(tools.move_path, { from: "src", to: "lib" })).toMatchObject({ ok: true, imports: "Imports updated in 1" });
  expect(Object.keys(fs.files).sort()).toEqual(["/w/lib/a.ts", "/w/lib/deep/b.ts", "/w/logo.png", "/w/user.ts"]);
  await restoreTo(turn);
  expect(fs.files).toEqual(before);
});

it("deleted text comes back; what can't is said", async () => {
  const before = { ...fs.files };
  const turn = startTurn();
  expect(await call(tools.delete_path, { path: "src" })).toMatchObject({ ok: true, files: 2 });
  expect((await call(tools.delete_path, { path: "logo.png" })).note).toMatch(/isn't text can't be brought back/);
  await restoreTo(turn);
  expect(fs.files["/w/src/deep/b.ts"]).toBe("B");
  expect(Object.keys(before).length - Object.keys(fs.files).length).toBe(1);
});

it("the project itself, git's folder and missing paths are refused", async () => {
  for (const path of ["/w", "/w/../w", "/", "/w/.git/config"]) expect((await call(tools.delete_path, { path })).error, path).toBeTruthy();
  expect((await call(tools.delete_path, { path: "nope.ts" })).error).toMatch(/nothing at that path/);
  expect(Object.keys(fs.files)).toHaveLength(4);
});

it("deleting asks in every mode; moving inside the project follows the edit rules", () => {
  const c = { root: "/w", resolve: (p: string) => (p.startsWith("/") ? p : `/w/${p}`) };
  for (const mode of ["ask", "edits", "auto"] as const) {
    usePermissions.setState({ mode, rules: [] });
    expect(needsApproval("delete_path", { path: "a.ts" }, c)).toBe(true);
    expect(needsApproval("move_path", { from: "a.ts", to: "b.ts" }, c)).toBe(mode === "ask");
    expect(needsApproval("move_path", { from: "a.ts", to: "/etc/b.ts" }, c)).toBe(true);
    expect(needsApproval("terminal_send", { text: "print(1)" }, c)).toBe(mode !== "auto");
    expect(needsApproval("terminal_send", { text: "shutil.rmtree('x')" }, c)).toBe(true);
    expect(needsApproval("terminal_open", { command: "sudo su" }, c)).toBe(true);
  }
});
