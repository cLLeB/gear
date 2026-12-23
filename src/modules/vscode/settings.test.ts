import { describe, expect, it } from "vitest";
import { FEATURE_DEFAULTS } from "@/modules/settings/featureSettings";
import { DEFAULT_PREFERENCES } from "@/modules/settings/store";
import { SHORTCUTS } from "@/modules/shortcuts/shortcuts";
import { importForeignThemes } from "@/modules/theme/importForeign";
import { readKey, readKeybindings, readSettings, themeText, withKeys } from "./settings";

const all = {
  "editor.fontFamily": "'Fira Code', Consolas", "editor.fontSize": 60, "editor.wordWrap": "bounded", "editor.wordWrapColumn": 100, "editor.formatOnSave": true,
  "editor.defaultFormatter": "esbenp.prettier-vscode", "files.autoSave": "afterDelay", "files.autoSaveDelay": 500, "editor.minimap.enabled": false, "editor.stickyScroll.enabled": false,
  "editor.bracketPairColorization.enabled": true, "editor.rulers": [80, { column: 120, color: "#fff" }], "editor.renderWhitespace": "all", "editor.inlayHints.enabled": "offUnlessPressed",
  "terminal.integrated.fontFamily": "Hack", "terminal.integrated.fontSize": 14, "terminal.integrated.cursorStyle": "line", "terminal.integrated.cursorBlinking": true,
  "terminal.integrated.scrollback": 9999999, "terminal.integrated.copyOnSelection": true, "workbench.sideBar.location": "right",
};

describe("settings from VS Code", () => {
  it("become values of the type and range Gear stores", () => {
    const got = readSettings(all, ["vscodevim.vim"]);
    const flat = Object.fromEntries(got.flatMap((c) => c.targets).map((t) => ["pref" in t ? t.pref : t.feature, t.value]));
    expect(flat).toMatchObject({ "editor.fontFamily": "'Fira Code', Consolas", editorFontSize: 32, wordWrap: true, wordWrapColumn: 100, editorFormatter: "prettier", editorAutoSaveDelay: 500, "editor.rulers": "80, 120", "editor.inlayHints": false, terminalCursorStyle: "bar", terminalScrollback: 50000, sidebarPosition: "right", vimMode: true });
    for (const t of got.flatMap((c) => c.targets)) {
      const now = "pref" in t ? (DEFAULT_PREFERENCES as Record<string, unknown>)[t.pref] : FEATURE_DEFAULTS[t.feature];
      expect([JSON.stringify(t), typeof t.value]).toEqual([JSON.stringify(t), typeof now]);
    }
  });
  it("that aren't there or make no sense are left alone", () => {
    expect(readSettings({ "editor.fontSize": "big", "editor.rulers": [], "editor.defaultFormatter": "who.knows", "workbench.colorTheme": "X" })).toEqual([]);
  });
});

describe("keybindings from VS Code", () => {
  it("reads keys, and says no to what Gear can't match", () => {
    expect(readKey("ctrl+shift+p")).toEqual({ key: "p", ctrl: true, shift: true });
    expect(readKey("cmd+alt+left")).toEqual({ key: "ArrowLeft", alt: true, meta: true });
    expect(readKey("ctrl++")).toEqual({ key: "+", ctrl: true });
    expect(readKey("f5")).toEqual({ key: "F5" });
    for (const k of ["ctrl+k ctrl+s", "ctrl+oem_3", "a", "shift+tab", ""]) expect(readKey(k)).toBeNull();
  });
  it("moves a key from the command that had it", () => {
    const list = [{ key: "ctrl+b", command: "workbench.action.quickOpen" }, { key: "ctrl+k ctrl+x", command: "actions.find" }, { key: "f9", command: "-actions.find" }, { key: "f8", command: "some.extension" }];
    const current = { "sidebar.toggle": [{ key: "b", ctrl: true }, { key: "F2" }] };
    const { changes, skipped } = readKeybindings(list, SHORTCUTS, current);
    expect(skipped).toBe(2);
    expect(changes).toEqual([{ id: "quickOpen", bindings: [{ key: "b", ctrl: true }], takesFrom: ["sidebar.toggle"], shellKey: true }]);
    expect(withKeys(changes, SHORTCUTS, current)).toEqual({ quickOpen: [{ key: "b", ctrl: true }], "sidebar.toggle": [{ key: "F2" }] });
    expect(readKeybindings(list, SHORTCUTS, withKeys(changes, SHORTCUTS, current)).changes).toEqual([]);
  });
});

describe("a VS Code theme", () => {
  it("is importable even without terminal colours, its own over included ones", () => {
    const text = themeText("Night", [{ colors: { "editor.background": "#101010" } }, { type: "dark", colors: { "editor.background": "#222222", "editor.foreground": "#eeeeee" } }], "vs-dark")!;
    const [t] = importForeignThemes("x.json", text);
    expect([t.name, t.variants.dark?.terminal?.background, t.variants.dark?.terminal?.foreground, t.variants.dark?.terminal?.ansi?.[1]]).toEqual(["Night", "#101010", "#eeeeee", "#cd3131"]);
    expect(themeText("x", [{}], undefined)).toBeNull();
  });
});
