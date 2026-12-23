// What a VS Code (or Cursor, Windsurf…) settings.json and keybindings.json
// mean in Gear. Only what the user set themselves is in those files.

import type { FeatureKey } from "@/modules/settings/featureSettings";
import type { EditorFormatter, Preferences } from "@/modules/settings/store";
import { chordKey } from "@/modules/shortcuts/conflicts";
import type { KeyBinding, Shortcut, ShortcutId } from "@/modules/shortcuts/shortcuts";

export type Target = { pref: keyof Preferences; value: unknown } | { feature: FeatureKey; value: string | boolean | number };
export interface SettingChange {
  label: string;
  /** As shown to the user. */
  value: string;
  targets: Target[];
}

const FORMATTERS: Record<string, EditorFormatter> = {
  "esbenp.prettier-vscode": "prettier",
  "biomejs.biome": "biome",
  "charliermarsh.ruff": "ruff",
  "golang.go": "gofmt",
  "rust-lang.rust-analyzer": "rustfmt",
  "ms-vscode.cpptools": "clang-format",
  "xaver.clang-format": "clang-format",
  "llvm-vs-code-extensions.vscode-clangd": "clang-format",
  "foxundermoon.shell-format": "shfmt",
  "ziglang.vscode-zig": "zigfmt",
};

type Json = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);
const onOff = (v: unknown) => (v ? "on" : "off");

/** Settings that Gear has too, in Gear's terms. `extensions` are the editor's installed ones ("publisher.name"). */
export function readSettings(s: Json, extensions: readonly string[] = []): SettingChange[] {
  const out: SettingChange[] = [];
  const add = (label: string, value: string, ...targets: Target[]) => out.push({ label, value, targets });
  const flag = (key: string, label: string, target: (v: boolean) => Target) => typeof s[key] === "boolean" && add(label, onOff(s[key]), target(s[key]));

  const font = str(s["editor.fontFamily"]);
  if (font) add("Editor font", font, { feature: "editor.fontFamily", value: font });
  const size = num(s["editor.fontSize"], 8, 32);
  if (size) add("Editor text size", String(size), { pref: "editorFontSize", value: size });
  const wrap = str(s["editor.wordWrap"]);
  if (wrap) {
    const column = wrap === "on" ? 500 : (num(s["editor.wordWrapColumn"], 20, 500) ?? 80);
    if (wrap === "off") add("Word wrap", "off", { pref: "wordWrap", value: false });
    else add("Word wrap", wrap === "on" ? "at the window's edge" : `at column ${column}`, { pref: "wordWrap", value: true }, { pref: "wordWrapColumn", value: column });
  }
  flag("editor.formatOnSave", "Format on save", (value) => ({ pref: "editorFormatOnSave", value }));
  const formatter = FORMATTERS[str(s["editor.defaultFormatter"]) ?? ""];
  if (formatter) add("Formatter", formatter, { pref: "editorFormatter", value: formatter });
  const save = str(s["files.autoSave"]);
  if (save) {
    const delay = num(s["files.autoSaveDelay"], 100, 60_000);
    const on = save !== "off";
    add("Auto save", on && delay ? `after ${delay} ms` : onOff(on), { pref: "editorAutoSave", value: on }, ...(on && delay ? [{ pref: "editorAutoSaveDelay", value: Math.round(delay) } as const] : []));
  }
  flag("editor.minimap.enabled", "Minimap", (value) => ({ feature: "editor.minimap", value }));
  flag("editor.stickyScroll.enabled", "Sticky scroll", (value) => ({ feature: "editor.stickyScroll", value }));
  flag("editor.bracketPairColorization.enabled", "Rainbow brackets", (value) => ({ feature: "editor.rainbowBrackets", value }));
  const rulers = Array.isArray(s["editor.rulers"]) ? s["editor.rulers"].map((r) => (typeof r === "number" ? r : (r as Json | null)?.column)).filter((r) => typeof r === "number" && r > 0) : [];
  if (rulers.length) add("Vertical rulers", rulers.join(", "), { feature: "editor.rulers", value: rulers.join(", ") });
  const space = str(s["editor.renderWhitespace"]);
  if (space === "all" || space === "none") add("Show whitespace", onOff(space === "all"), { feature: "editor.renderWhitespace", value: space === "all" });
  else if (space === "trailing") add("Highlight trailing whitespace", "on", { feature: "editor.highlightTrailingWhitespace", value: true });
  const hints = str(s["editor.inlayHints.enabled"]);
  if (hints) add("Inlay hints", onOff(hints === "on" || hints === "onUnlessPressed"), { feature: "editor.inlayHints", value: hints === "on" || hints === "onUnlessPressed" });

  const tFont = str(s["terminal.integrated.fontFamily"]);
  if (tFont) add("Terminal font", tFont, { pref: "terminalFontFamily", value: tFont });
  const tSize = num(s["terminal.integrated.fontSize"], 8, 32);
  if (tSize) add("Terminal text size", String(tSize), { pref: "terminalFontSize", value: tSize });
  const cursor = ({ block: "block", line: "bar", underline: "underline" } as Record<string, string>)[str(s["terminal.integrated.cursorStyle"]) ?? ""];
  if (cursor) add("Terminal cursor", cursor, { pref: "terminalCursorStyle", value: cursor });
  flag("terminal.integrated.cursorBlinking", "Terminal cursor blinks", (value) => ({ pref: "terminalCursorBlink", value }));
  const back = num(s["terminal.integrated.scrollback"], 200, 50_000);
  if (back) add("Terminal history", `${back} lines`, { pref: "terminalScrollback", value: Math.round(back) });
  flag("terminal.integrated.copyOnSelection", "Copy on select in terminals", (value) => ({ feature: "terminal.copyOnSelect", value }));
  const side = str(s["workbench.sideBar.location"]);
  if (side === "left" || side === "right") add("Sidebar", side, { pref: "sidebarPosition", value: side });
  if (extensions.some((e) => /^(vscodevim\.vim|asvetliakov\.vscode-neovim)$/i.test(e))) add("Vim keys", "on", { pref: "vimMode", value: true });
  return out;
}

// ---------------------------------------------------------------- keybindings

const COMMANDS: Record<string, ShortcutId> = {
  "workbench.action.showCommands": "commandPalette.open",
  "workbench.action.quickOpen": "quickOpen",
  "workbench.action.openSettings": "settings.open",
  "workbench.action.openGlobalKeybindings": "shortcuts.open",
  "workbench.action.files.newUntitledFile": "tab.newEditor",
  "workbench.action.terminal.new": "tab.new",
  "workbench.action.closeActiveEditor": "tab.close",
  "workbench.action.reopenClosedEditor": "tab.reopenClosed",
  "workbench.action.closeOtherEditors": "tab.closeOthers",
  "workbench.action.nextEditor": "tab.next",
  "workbench.action.previousEditor": "tab.prev",
  "workbench.action.splitEditor": "pane.splitRight",
  "workbench.action.splitEditorRight": "pane.splitRight",
  "workbench.action.splitEditorDown": "pane.splitDown",
  "workbench.action.focusNextGroup": "pane.focusNext",
  "workbench.action.focusPreviousGroup": "pane.focusPrev",
  "workbench.action.findInFiles": "search.inFiles",
  "workbench.view.search": "search.inFiles",
  "actions.find": "search.focus",
  "workbench.view.explorer": "explorer.focus",
  "workbench.action.toggleSidebarVisibility": "sidebar.toggle",
  "workbench.action.zoomIn": "view.zoomIn",
  "workbench.action.zoomOut": "view.zoomOut",
  "workbench.action.zoomReset": "view.zoomReset",
  "workbench.action.toggleZenMode": "view.zenMode",
  "workbench.action.debug.start": "debug.startOrPause",
  "workbench.action.debug.continue": "debug.startOrPause",
  "workbench.action.debug.stepOver": "debug.stepOver",
  "workbench.action.debug.stepInto": "debug.stepInto",
  "workbench.action.debug.stepOut": "debug.stepOut",
  "workbench.action.debug.stop": "debug.stop",
  "editor.debug.action.toggleBreakpoint": "debug.toggleBreakpoint",
  "workbench.action.terminal.clear": "terminal.clear",
  "workbench.action.chat.open": "ai.toggle",
  "aichat.newchataction": "ai.toggle",
  "composerMode.agent": "ai.toggle",
  "inlineChat.start": "ai.inlineEdit",
  "aipopup.action.modal.generate": "ai.inlineEdit",
  "code-runner.run": "run.file",
};

const KEYS: Record<string, string> = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", escape: "Escape", enter: "Enter", tab: "Tab", space: " ", backspace: "Backspace", delete: "Delete", insert: "Insert", home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown" };

/** "ctrl+shift+k" as Gear stores it; null for two-step chords and keys named by position. */
export function readKey(key: string): KeyBinding | null {
  const k = key.trim().toLowerCase();
  if (!k || k.includes(" ")) return null;
  // The key itself may be "+".
  const parts = k.endsWith("++") ? [...k.slice(0, -2).split("+"), "+"] : k.split("+");
  const last = parts.pop() ?? "";
  const b: KeyBinding = { key: KEYS[last] ?? (/^f\d{1,2}$/.test(last) ? last.toUpperCase() : last) };
  if (!KEYS[last] && !/^f\d{1,2}$/.test(last) && last.length !== 1) return null;
  for (const m of parts) {
    if (m === "ctrl" || m === "shift" || m === "alt") b[m] = true;
    else if (m === "cmd" || m === "meta" || m === "win") b.meta = true;
    else return null;
  }
  return b.ctrl || b.alt || b.meta || /^F\d/.test(b.key) ? b : null;
}

export interface KeyChange {
  id: ShortcutId;
  bindings: KeyBinding[];
  /** Commands that have one of these keys now, and lose it. */
  takesFrom: ShortcutId[];
  /** A key shells use (Ctrl+letter), which terminals would no longer get. */
  shellKey: boolean;
}

export function readKeybindings(list: unknown, shortcuts: readonly Shortcut[], current: Partial<Record<ShortcutId, KeyBinding[]>>): { changes: KeyChange[]; skipped: number } {
  const wanted = new Map<ShortcutId, KeyBinding[]>();
  let skipped = 0;
  for (const e of Array.isArray(list) ? (list as Json[]) : []) {
    const command = str(e?.command);
    const key = str(e?.key);
    // A leading "-" removes one of VS Code's own keys, which Gear doesn't have.
    if (!command || !key || command.startsWith("-")) continue;
    const id = COMMANDS[command];
    const b = id ? readKey(key) : null;
    if (!id || !b) {
      skipped++;
      continue;
    }
    const had = wanted.get(id) ?? [];
    if (!had.some((x) => chordKey(x) === chordKey(b))) wanted.set(id, [...had, b]);
  }
  const now = (s: Shortcut) => current[s.id] ?? s.defaultBindings;
  const changes: KeyChange[] = [];
  for (const [id, bindings] of wanted) {
    const mine = shortcuts.find((s) => s.id === id);
    if (!mine) continue;
    const keys = new Set(bindings.map(chordKey));
    if (now(mine).length === keys.size && now(mine).every((b) => keys.has(chordKey(b)))) continue;
    changes.push({
      id,
      bindings,
      takesFrom: shortcuts.filter((s) => s.id !== id && now(s).some((b) => keys.has(chordKey(b)))).map((s) => s.id),
      shellKey: bindings.some((b) => b.ctrl && !b.shift && !b.alt && !b.meta && /^[a-z]$/.test(b.key)),
    });
  }
  return { changes, skipped };
}

/** Gear's shortcuts with the chosen changes made; a key goes to one command only. */
export function withKeys(changes: readonly KeyChange[], shortcuts: readonly Shortcut[], current: Partial<Record<ShortcutId, KeyBinding[]>>): Partial<Record<ShortcutId, KeyBinding[]>> {
  const out = { ...current };
  for (const c of changes) {
    const keys = new Set(c.bindings.map(chordKey));
    for (const id of c.takesFrom) {
      const s = shortcuts.find((x) => x.id === id);
      if (s) out[id] = (out[id] ?? s.defaultBindings).filter((b) => !keys.has(chordKey(b)));
    }
    out[c.id] = c.bindings;
  }
  return out;
}

// ---------------------------------------------------------------- colours

const ANSI = ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"].flatMap((c) => [`terminal.ansi${c}`, `terminal.ansiBright${c}`]);
// What VS Code uses where a theme leaves the terminal's colours out.
const DARK = ["#000000", "#666666", "#cd3131", "#f14c4c", "#0dbc79", "#23d18b", "#e5e510", "#f5f543", "#2472c8", "#3b8eea", "#bc3fbc", "#d670d6", "#11a8cd", "#29b8db", "#e5e5e5", "#e5e5e5"];
const LIGHT = ["#000000", "#666666", "#cd3131", "#cd3131", "#107c10", "#14ce14", "#949800", "#b5ba00", "#0451a5", "#0451a5", "#bc05bc", "#bc05bc", "#0598bc", "#0598bc", "#555555", "#a5a5a5"];

/** A VS Code theme file (with the ones it includes, outermost first) that Gear's theme import can read; null when it sets no background. */
export function themeText(name: string, files: readonly Json[], uiTheme: string | undefined): string | null {
  const colors: Json = Object.assign({}, ...[...files].reverse().map((f) => f.colors ?? {}));
  if (!str(colors["editor.background"])) return null;
  const base = uiTheme === "vs" || uiTheme === "hc-light" || files.some((f) => f.type === "light") ? LIGHT : DARK;
  ANSI.forEach((k, i) => (colors[k] ??= base[i]));
  return JSON.stringify({ name, colors });
}
