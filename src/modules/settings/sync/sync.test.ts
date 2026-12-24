import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  repo: null as null | { private: boolean; sha: string | null; content: string },
  written: "",
  /** Runs once, between our read and our write. */
  meanwhile: null as null | (() => void),
  puts: 0,
  stores: {} as Record<string, Map<string, unknown>>,
  pick: undefined as unknown,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/modules/quick-pick", () => ({ quickPick: async () => h.pick }));
vi.mock("@tauri-apps/api/path", () => ({ appCacheDir: async () => "/cache" }));
vi.mock("@tauri-apps/api/event", () => ({ emit: async () => {}, listen: async () => () => {} }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    m: Map<string, unknown>;
    constructor(path: string) {
      this.m = h.stores[path] ??= new Map();
    }
    get = async (k: string) => this.m.get(k);
    set = async (k: string, v: unknown) => void this.m.set(k, v);
    entries = async () => [...this.m.entries()];
    save = async () => {};
    onChange = async () => () => {};
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, a: { command: string; content: string }) => {
    if (cmd === "fs_write_file") return void (h.written = a.content);
    const ok = (stdout: string) => ({ stdout, stderr: "", exit_code: 0, truncated: false, timed_out: false });
    const no = (code: number) => ({ stdout: "", stderr: `gh: Nope (HTTP ${code})`, exit_code: 1, truncated: false, timed_out: false });
    const c = a.command;
    if (c.includes("api user")) return ok("octo\n");
    if (c.includes("repo create")) {
      expect(c).toContain("--private");
      h.repo = { private: true, sha: null, content: "" };
      return ok("");
    }
    if (!h.repo) return no(404);
    if (c.includes("--method PUT")) {
      h.puts++;
      h.meanwhile?.();
      h.meanwhile = null;
      const body = JSON.parse(h.written) as { sha?: string; content: string };
      if ((body.sha ?? null) !== h.repo.sha) return no(409);
      h.repo = { ...h.repo, sha: `v${h.puts}`, content: body.content };
      return ok(`v${h.puts}\n`);
    }
    if (c.includes("/contents/")) return h.repo.sha ? ok(JSON.stringify({ sha: h.repo.sha, content: h.repo.content })) : no(404);
    return ok(`${h.repo.private}\n`);
  },
}));

import { decode, encode } from "./github";
import { syncNow, turnOffSync, turnOnSync, useSettingsSync } from "./sync";

const prefs = () => Object.values(h.stores).find((m) => m.has("vimMode") || m.has("marker")) as Map<string, unknown>;
const cloud = () => (JSON.parse(decode(h.repo?.content ?? "")) as { items: Record<string, unknown> }).items;
const put = (items: Record<string, unknown>, sha: string) => (h.repo = { private: true, sha, content: encode(JSON.stringify({ version: 1, items })) });

beforeEach(async () => {
  await turnOffSync();
  h.repo = null;
  h.puts = 0;
  h.meanwhile = null;
  h.pick = true;
  for (const m of Object.values(h.stores)) m.clear();
  const settings = Object.entries(h.stores).find(([k]) => /settings/i.test(k) && !/sync/.test(k))?.[1];
  settings?.set("marker", 1).set("vimMode", true).set("customInstructions", "Grüße 👋").set("terminalShell", "/bin/x");
  for (const f of Object.values(toast)) f.mockClear();
});

it("makes a private repository and stores the settings there", async () => {
  await turnOnSync();
  expect(useSettingsSync.getState()).toMatchObject({ on: true, login: "octo", error: null });
  expect(cloud()).toEqual({ "pref:vimMode": true, "pref:customInstructions": "Grüße 👋" });
});

it("does nothing when the user backs out", async () => {
  h.pick = undefined;
  await turnOnSync();
  expect(h.repo).toBeNull();
  expect(useSettingsSync.getState().on).toBe(false);
});

it("won't use a public repository", async () => {
  h.repo = { private: false, sha: null, content: "" };
  await turnOnSync();
  expect(h.puts).toBe(0);
  expect(useSettingsSync.getState().error).toContain("public");
});

it("takes the synced settings when asked to, and keeps what only this computer has", async () => {
  put({ "pref:vimMode": true, "pref:customInstructions": "theirs", "pref:editorFontSize": 18 }, "r1");
  prefs().set("wordWrap", true);
  h.pick = "there";
  await turnOnSync();
  expect(prefs().get("customInstructions")).toBe("theirs");
  expect(prefs().get("editorFontSize")).toBe(18);
  expect(cloud()["pref:wordWrap"]).toBe(true);
});

it("loses neither change when another computer writes at the same moment", async () => {
  await turnOnSync();
  prefs().set("wordWrap", true);
  h.meanwhile = () => put({ ...cloud(), "pref:editorFontSize": 18 }, "other");
  await syncNow();
  expect(cloud()).toMatchObject({ "pref:wordWrap": true, "pref:editorFontSize": 18 });
  expect(prefs().get("editorFontSize")).toBe(18);
  expect(prefs().get("wordWrap")).toBe(true);
  expect(prefs().get("terminalShell")).toBe("/bin/x");
});

it("sends nothing when nothing changed", async () => {
  await turnOnSync();
  await syncNow();
  expect(h.puts).toBe(1);
});
