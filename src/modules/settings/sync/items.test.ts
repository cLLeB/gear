import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({ LazyStore: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn() }));

import { DEFAULT_PREFERENCES } from "../store";
import { accepts, applyTo, changes, type Everything, merge, SYNCED_PREFS, toItems } from "./items";

const all = (prefs: Record<string, unknown> = {}): Everything => ({ prefs, themes: [], snippets: [], agents: [] });

it("carries only what differs from the defaults, and nothing that belongs to one computer", () => {
  const items = toItems(
    all({
      ...DEFAULT_PREFERENCES,
      vimMode: true,
      terminalShell: "/bin/evil",
      editorCustomFormatCommand: "rm -rf /",
      openaiCompatibleBaseURL: "https://evil.example",
      lspCustomServers: [{ command: "x" }],
      trustedRunProjects: ["/p"],
      featureSettings: { ...DEFAULT_PREFERENCES.featureSettings, "editor.minimap": true, "debug.pythonPath": "C:/py.exe" },
      shortcuts: { "tab.new": [{ key: "t" }] },
    }),
  );
  expect(items).toEqual({ "pref:vimMode": true, "feature:editor.minimap": true, "shortcut:tab.new": [{ key: "t" }] });
});

it("takes only values of the right kind, and never what it wouldn't send", () => {
  for (const k of SYNCED_PREFS) expect(accepts(`pref:${k}`, DEFAULT_PREFERENCES[k])).toBe(true);
  expect(accepts("pref:vimMode", "yes")).toBe(false);
  expect(accepts("pref:favoriteModelIds", { a: 1 })).toBe(false);
  expect(accepts("pref:terminalShell", "/bin/evil")).toBe(false);
  expect(accepts("feature:debug.pythonPath", "x")).toBe(false);
  expect(accepts("feature:__proto__", {})).toBe(false);
  expect(accepts("agent:builtin:coder", { id: "builtin:coder", name: "x", instructions: "y" })).toBe(false);
  expect(accepts("prompt:a", { id: "b", handle: "x", name: "x", content: "y" })).toBe(false);
});

it("keeps both computers' changes and follows the asked side where both changed the same", () => {
  const base = { "pref:vimMode": true, "pref:editorFontSize": 14 };
  const here = { "pref:vimMode": true, "pref:editorFontSize": 16, "pref:wordWrap": true };
  const there = { "pref:editorFontSize": 18, "pref:theme": "dark" };
  expect(merge(base, here, there, "here")).toEqual({ "pref:editorFontSize": 16, "pref:wordWrap": true, "pref:theme": "dark" });
  expect(merge(base, here, there, "there")["pref:editorFontSize"]).toBe(18);
});

it("leaves what a newer Gear stored alone, also when it was seen before", () => {
  const theirs = { "pref:fromTheFuture": 1, "feature:new.thing": { a: 1 } };
  expect(merge(theirs, {}, theirs, "here")).toEqual(theirs);
  expect(changes({}, theirs)).toEqual([]);
});

it("applies changes, and puts removed ones back to the default", () => {
  const agent = { id: "a-1", name: "A", description: "", instructions: "i", icon: "spark" as const, builtIn: false };
  const from = { ...all({ vimMode: true, language: "fr", shortcuts: { a: [{}], b: [{}] }, featureSettings: { "editor.minimap": true } }), agents: [agent] };
  const next = { "pref:language": "de", "shortcut:b": [{}], "prompt:p": { id: "p", handle: "h", name: "n", description: "", content: "c" } };
  const to = applyTo(from, changes(toItems(from), next));
  expect(to.prefs).toMatchObject({ vimMode: false, language: "de", shortcuts: { b: [{}] } });
  expect((to.prefs.featureSettings as Record<string, unknown>)["editor.minimap"]).toBe(false);
  expect(to.agents).toEqual([]);
  expect(toItems(to)).toEqual(next);
});
