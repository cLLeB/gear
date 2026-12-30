import { IS_MAC, MOD_PROP } from "@/lib/platform";

/**
 * Single source of truth for keyboard shortcuts.
 */

export type ShortcutId =
  | "commandPalette.open"
  | "tab.new"
  | "tab.newPrivate"
  | "tab.newBlocks"
  | "space.overview"
  | "tab.newPreview"
  | "tab.newEditor"
  | "tab.close"
  | "tab.reopenClosed"
  | "tab.closeOthers"
  | "tab.next"
  | "tab.prev"
  | "tab.selectByIndex"
  | "pane.splitRight"
  | "pane.splitDown"
  | "pane.close"
  | "split.toggle"
  | "pane.focusNext"
  | "pane.focusPrev"
  | "pane.swapLeft"
  | "pane.swapRight"
  | "pane.swapUp"
  | "pane.swapDown"
  | "pane.source"
  | "pane.toggleZoom"
  | "search.focus"
  | "explorer.search"
  | "search.inFiles"
  | "quickOpen"
  | "explorer.focus"
  | "explorer.toggleHidden"
  | "view.zoomIn"
  | "view.zoomOut"
  | "view.zoomReset"
  | "view.zenMode"
  | "view.rewind"
  | "ai.toggle"
  | "ai.toggleMini"
  | "ai.askSelection"
  | "ai.inlineEdit"
  | "ai.mentionClaudeCode"
  | "shortcuts.open"
  | "settings.open"
  | "sidebar.toggle"
  | "run.file"
  | "run.togglePanel"
  | "run.selection"
  | "debug.startOrPause"
  | "debug.toggleBreakpoint"
  | "debug.stepOver"
  | "debug.stepInto"
  | "debug.stepOut"
  | "debug.stop"
  | "terminal.clear"
  | "terminal.toggleInput"
  | "blocks.prev"
  | "blocks.next"
  | "editor.undo"
  | "editor.redo"
  | "editor.save"
  | "editor.findReplace"
  | "editor.fold"
  | "editor.unfold"
  | "editor.toggleComment"
  | "editor.duplicateLine"
  | "editor.moveLineUp"
  | "editor.moveLineDown"
  | "editor.deleteLine"
  | "editor.gotoLine"
  | "editor.toggleWordWrap"
  | "editor.toggleBlame";

export type ShortcutGroup =
  | "General"
  | "Tabs"
  | "Panes"
  | "Search"
  | "AI"
  | "View"
  | "Editor";

export type KeyBinding = {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
};

export type Shortcut = {
  id: ShortcutId;
  label: string;
  group: ShortcutGroup;
  defaultBindings: KeyBinding[];
  allowRepeat?: boolean;
};

// Global shortcuts are matched before the terminal sees the key, and off
// macOS a plain Ctrl+letter is a readline key in every shell (Ctrl+E end of
// line, Ctrl+P previous command, Ctrl+W delete word, Ctrl+U kill line, Ctrl+D
// end of input). Those commands take Ctrl+Shift there, as Windows Terminal
// does; Cmd never reaches the shell, so macOS keeps the single-modifier keys.
const shellSafe = (mac: KeyBinding, other: KeyBinding): KeyBinding[] => [
  IS_MAC ? mac : other,
];

export const SHORTCUTS: Shortcut[] = [
  {
    id: "commandPalette.open",
    label: "Open command palette",
    group: "General",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "p" }],
  },
  {
    id: "quickOpen",
    label: "Go to file",
    group: "General",
    defaultBindings: shellSafe({ meta: true, key: "p" }, { ctrl: true, shift: true, key: "o" }),
  },
  {
    id: "settings.open",
    label: "Open settings",
    group: "General",
    defaultBindings: [{ [MOD_PROP]: true, key: "," }],
  },
  {
    id: "shortcuts.open",
    label: "Show keyboard shortcuts",
    group: "General",
    defaultBindings: [{ [MOD_PROP]: true, key: "k" }],
  },
  {
    id: "tab.new",
    label: "New tab",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, key: "t" }],
  },
  {
    id: "tab.newPrivate",
    label: "New private terminal",
    group: "Tabs",
    // Plain Ctrl+R is reverse history search in bash, zsh and PowerShell;
    // add Shift so the shell keeps it. Cmd+R doesn't collide on macOS.
    defaultBindings: IS_MAC ? [{ meta: true, key: "r" }] : [{ ctrl: true, shift: true, key: "r" }],
  },
  {
    id: "tab.reopenClosed",
    label: "Reopen closed tab",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "t" }],
  },
  {
    id: "tab.newBlocks",
    label: "New block terminal",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "t" }],
  },
  {
    id: "space.overview",
    label: "Open spaces",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "s" }],
  },
  {
    id: "tab.newPreview",
    label: "New preview tab",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "b" }],
  },
  {
    id: "tab.newEditor",
    label: "New editor tab",
    group: "Tabs",
    defaultBindings: shellSafe({ meta: true, key: "e" }, { ctrl: true, shift: true, key: "n" }),
  },
  {
    id: "tab.close",
    label: "Close tab or pane",
    group: "Tabs",
    defaultBindings: shellSafe({ meta: true, key: "w" }, { ctrl: true, shift: true, key: "w" }),
  },
  {
    id: "pane.splitRight",
    label: "Split pane right",
    group: "Panes",
    defaultBindings: shellSafe({ meta: true, key: "d" }, { ctrl: true, shift: true, key: "d" }),
  },
  {
    id: "pane.splitDown",
    label: "Split pane down",
    group: "Panes",
    defaultBindings: shellSafe(
      { meta: true, shift: true, key: "d" },
      { ctrl: true, alt: true, shift: true, key: "d" },
    ),
  },
  {
    id: "split.toggle",
    label: "Two tabs side by side",
    group: "Panes",
    // Plain Ctrl+\ is "quit" in a terminal.
    defaultBindings: shellSafe({ meta: true, key: "\\" }, { ctrl: true, shift: true, key: "\\" }),
  },
  {
    id: "pane.focusNext",
    label: "Focus next pane or side",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, key: "]" }],
  },
  {
    id: "pane.focusPrev",
    label: "Focus previous pane or side",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, key: "[" }],
  },
  {
    id: "pane.swapLeft",
    label: "Swap pane left",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "ArrowLeft" }],
  },
  {
    id: "pane.swapRight",
    label: "Swap pane right",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "ArrowRight" }],
  },
  {
    id: "pane.swapUp",
    label: "Swap pane up",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "ArrowUp" }],
  },
  {
    id: "pane.swapDown",
    label: "Swap pane down",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "ArrowDown" }],
  },
  {
    id: "pane.toggleZoom",
    label: "Toggle pane zoom",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "Enter" }],
  },
  {
    id: "pane.source",
    label: "Toggle source panel",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, key: "g" }],
  },
  {
    id: "tab.next",
    label: "Next tab",
    group: "Tabs",
    defaultBindings: [{ ctrl: true, key: "Tab" }],
  },
  {
    id: "tab.prev",
    label: "Previous tab",
    group: "Tabs",
    defaultBindings: [{ ctrl: true, shift: true, key: "Tab" }],
  },
  {
    id: "tab.selectByIndex",
    label: "Jump to tab 1–9",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, key: "1" }],
  },
  {
    id: "search.inFiles",
    label: "Find in files",
    group: "Search",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "f" }],
  },
  {
    id: "explorer.search",
    label: "Filter file names in the explorer",
    group: "Search",
    defaultBindings: [],
  },
  {
    id: "search.focus",
    label: "Find in terminal",
    group: "Search",
    defaultBindings: [{ [MOD_PROP]: true, key: "f" }],
  },
  {
    id: "ai.toggle",
    label: "Toggle AI agent",
    group: "AI",
    defaultBindings: [{ [MOD_PROP]: true, key: "i" }],
  },
  {
    id: "ai.toggleMini",
    label: "Toggle AI chat window",
    group: "AI",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "i" }],
  },
  {
    id: "ai.askSelection",
    label: "Ask AI about selection",
    group: "AI",
    // Keep Mod+L available to the shell for clear-screen, including when
    // terminal text is selected and this shortcut is otherwise eligible.
    defaultBindings: [{ [MOD_PROP]: true, key: "j" }],
  },
  {
    id: "ai.inlineEdit",
    label: "Edit with AI in the editor",
    group: "AI",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "j" }],
  },
  {
    id: "ai.mentionClaudeCode",
    label: "Mention file and selection in Claude Code",
    group: "AI",
    // As in VS Code, for `claude` running in a terminal.
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "k" }],
  },
  {
    id: "sidebar.toggle",
    label: "Toggle file explorer",
    group: "View",
    defaultBindings: [{ [MOD_PROP]: true, key: "b" }],
  },
  {
    id: "explorer.focus",
    label: "Toggle file explorer focus",
    group: "View",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "e" }],
  },
  {
    id: "explorer.toggleHidden",
    label: "Toggle hidden files",
    group: "View",
    // Finder's toggle. Matched on the physical Period key, so it holds on
    // layouts where Shift+. types something else.
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "." }],
  },
  {
    id: "view.zoomIn",
    label: "Zoom in",
    group: "View",
    defaultBindings: [
      { [MOD_PROP]: true, key: "=" },
      { [MOD_PROP]: true, shift: true, key: "+" },
    ],
    allowRepeat: true,
  },
  {
    id: "view.zoomOut",
    label: "Zoom out",
    group: "View",
    defaultBindings: [
      { [MOD_PROP]: true, key: "-" },
      { [MOD_PROP]: true, shift: true, key: "_" },
    ],
    allowRepeat: true,
  },
  {
    id: "view.zoomReset",
    label: "Reset zoom",
    group: "View",
    defaultBindings: [{ [MOD_PROP]: true, key: "0" }],
  },
  // Editor undo/redo: App.tsx registers handlers and useGlobalShortcuts
  // preventDefaults on match. Keep Mod+Y and add the macOS Mod+Shift+Z.
  {
    id: "editor.undo",
    label: "Undo",
    group: "Editor",
    defaultBindings: [{ [MOD_PROP]: true, key: "z" }],
  },
  {
    id: "editor.redo",
    label: "Redo",
    group: "Editor",
    defaultBindings: [
      { [MOD_PROP]: true, key: "y" },
      { [MOD_PROP]: true, shift: true, key: "z" },
    ],
  },
  // Mod+S at the app layer so WKWebView cannot steal "Save Page".
  // CodeMirror also binds Mod-s; the global handler preventDefaults first.
  {
    id: "editor.save",
    label: "Save file",
    group: "Editor",
    defaultBindings: [{ [MOD_PROP]: true, key: "s" }],
  },
  {
    id: "editor.findReplace",
    label: "Find & Replace",
    group: "Editor",
    defaultBindings: [{ [MOD_PROP]: true, key: "h" }],
  },
  {
    id: "editor.fold",
    label: "Fold code",
    group: "Editor",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "[" }],
  },
  {
    id: "editor.unfold",
    label: "Unfold code",
    group: "Editor",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "]" }],
  },
  // --- Panes ---
  {
    id: "pane.close",
    label: "Close active pane",
    group: "Panes",
    // Off macOS, Ctrl+Shift+W is "Close tab or pane", which already closes the
    // active pane of a split tab.
    defaultBindings: IS_MAC ? [{ meta: true, shift: true, key: "w" }] : [],
  },
  // --- Tabs ---
  {
    id: "tab.closeOthers",
    label: "Close other tabs",
    group: "Tabs",
    defaultBindings: [],
  },
  // --- View ---
  {
    id: "view.zenMode",
    label: "Toggle zen mode",
    group: "View",
    // Not Shift+Z — that is CodeMirror's native redo in the editor.
    defaultBindings: IS_MAC
      ? [{ meta: true, shift: true, key: "'" }]
      : [{ ctrl: true, shift: true, key: "'" }],
  },
  {
    id: "view.rewind",
    label: "Toggle session timeline (Rewind)",
    group: "View",
    // Mod+Shift+T belongs to "New block terminal"; H for history.
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "h" }],
  },
  // --- Run ---
  {
    id: "run.file",
    label: "Run current file",
    group: "General",
    defaultBindings: [{ key: "F5" }],
  },
  {
    id: "run.togglePanel",
    label: "Show or hide the Run panel",
    group: "General",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "y" }],
  },
  {
    id: "run.selection",
    label: "Run selected code (or the current line)",
    group: "General",
    defaultBindings: [{ alt: true, shift: true, key: "Enter" }],
  },
  // --- Debug ---
  {
    id: "debug.startOrPause",
    label: "Start debugging / pause",
    group: "General",
    defaultBindings: [{ key: "F6" }],
  },
  {
    id: "debug.toggleBreakpoint",
    label: "Toggle breakpoint",
    group: "General",
    defaultBindings: [{ key: "F9" }],
  },
  {
    id: "debug.stepOver",
    label: "Step over (while paused)",
    group: "General",
    defaultBindings: [{ key: "F10" }],
    allowRepeat: true,
  },
  {
    id: "debug.stepInto",
    label: "Step into (while paused)",
    group: "General",
    defaultBindings: [{ key: "F11" }],
    allowRepeat: true,
  },
  {
    id: "debug.stepOut",
    label: "Step out (while paused)",
    group: "General",
    defaultBindings: [{ shift: true, key: "F11" }],
  },
  {
    id: "debug.stop",
    label: "Stop debugging",
    group: "General",
    defaultBindings: [{ shift: true, key: "F5" }],
  },
  // --- Terminal ---
  {
    id: "terminal.clear",
    label: "Clear terminal",
    group: "General",
    // macOS: Ctrl+K (Cmd+K opens the shortcuts sheet). Elsewhere Ctrl+K is
    // taken by that sheet, so clearing uses Ctrl+Shift+L (screen-clear key in
    // readline is Ctrl+L, plus Shift so the shell still gets plain Ctrl+L).
    defaultBindings: IS_MAC ? [{ ctrl: true, key: "k" }] : [{ ctrl: true, shift: true, key: "l" }],
  },
  {
    id: "terminal.toggleInput",
    label: "Toggle Shell / AI input",
    group: "General",
    // Not Ctrl+Shift+U: GNOME's input method takes that for Unicode entry.
    defaultBindings: shellSafe({ meta: true, key: "u" }, { ctrl: true, shift: true, key: "a" }),
  },
  {
    id: "blocks.prev",
    label: "Previous command block",
    group: "General",
    defaultBindings: [{ [MOD_PROP]: true, key: "ArrowUp" }],
    allowRepeat: true,
  },
  {
    id: "blocks.next",
    label: "Next command block",
    group: "General",
    defaultBindings: [{ [MOD_PROP]: true, key: "ArrowDown" }],
    allowRepeat: true,
  },
  // --- Editor (display-only; CodeMirror handles these keys natively) ---
  {
    id: "editor.toggleComment",
    label: "Toggle line comment",
    group: "Editor",
    defaultBindings: [{ [MOD_PROP]: true, key: "/" }],
  },
  {
    id: "editor.duplicateLine",
    label: "Duplicate line",
    group: "Editor",
    defaultBindings: [{ shift: true, alt: true, key: "ArrowDown" }],
  },
  {
    id: "editor.moveLineUp",
    label: "Move line up",
    group: "Editor",
    defaultBindings: [{ alt: true, key: "ArrowUp" }],
    allowRepeat: true,
  },
  {
    id: "editor.moveLineDown",
    label: "Move line down",
    group: "Editor",
    defaultBindings: [{ alt: true, key: "ArrowDown" }],
    allowRepeat: true,
  },
  {
    id: "editor.deleteLine",
    label: "Delete line",
    group: "Editor",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "k" }],
  },
  {
    id: "editor.gotoLine",
    label: "Go to line",
    group: "Editor",
    defaultBindings: [{ alt: true, key: "g" }],
  },
  {
    id: "editor.toggleWordWrap",
    label: "Toggle word wrap",
    group: "Editor",
    defaultBindings: [{ alt: true, key: "z" }],
  },
  {
    id: "editor.toggleBlame",
    label: "Toggle git blame",
    group: "Editor",
    defaultBindings: [{ alt: true, key: "b" }],
  },
];

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  "General",
  "Tabs",
  "Panes",
  "View",
  "Search",
  "AI",
  "Editor",
];

/**
 * Returns a formatted shortcut display string for the given id, using its
 * first default binding. Returns "" if the id or binding is not found.
 */
export function shortcutDisplay(id: ShortcutId): string {
  const s = SHORTCUTS.find((s) => s.id === id);
  if (!s || s.defaultBindings.length === 0) return "";
  return getBindingTokens(s.defaultBindings[0]).join(IS_MAC ? "" : "+");
}

/**
 * Matching logic: checks if a KeyboardEvent matches a KeyBinding.
 */
const CODE_TO_KEY: Record<string, string> = {
  Backslash: "\\",
  Slash: "/",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  Space: " ",
};

// Alt/Option combinations rewrite e.key ("ç", "«", "…", dead keys) on macOS and
// many non-US layouts; the physical key survives in e.code.
function keyFromCode(code: string): string | null {
  if (code.startsWith("Key")) return code.slice(3).toLowerCase();
  if (code.startsWith("Digit")) return code.slice(5);
  return CODE_TO_KEY[code] ?? null;
}

export function matchBinding(
  e: KeyboardEvent,
  binding: KeyBinding,
  id?: ShortcutId
): boolean {
  const eventKey = e.key.toLowerCase();
  const bindingKey = binding.key.toLowerCase();

  // Special case for Jump to Tab 1-9
  if (id === "tab.selectByIndex") {
    if (!/^[1-9]$/.test(e.key)) return false;
  } else if (eventKey !== bindingKey) {
    // Alt and Shift bindings fall back to the physical key: Option rewrites the
    // char on macOS ("«", dead keys) and Shift turns "." into ">".
    if (!binding.alt && !binding.shift) return false;
    if (keyFromCode(e.code) !== bindingKey) return false;
  }

  return (
    !!e.ctrlKey === !!binding.ctrl &&
    !!e.shiftKey === !!binding.shift &&
    !!e.altKey === !!binding.alt &&
    !!e.metaKey === !!binding.meta
  );
}

/**
 * Display helpers
 */
export function getBindingTokens(binding?: KeyBinding): string[] {
  if (!binding) return [];
  const tokens: string[] = [];
  if (IS_MAC) {
    if (binding.ctrl) tokens.push("⌃");
    if (binding.alt) tokens.push("⌥");
    if (binding.shift) tokens.push("⇧");
    if (binding.meta) tokens.push("⌘");
  } else {
    if (binding.ctrl) tokens.push("Ctrl");
    if (binding.alt) tokens.push("Alt");
    if (binding.shift) tokens.push("Shift");
    if (binding.meta) tokens.push("Win");
  }

  let keyLabel = binding.key;
  if (keyLabel === " ") keyLabel = "Space";
  else if (keyLabel === "ArrowUp") keyLabel = "↑";
  else if (keyLabel === "ArrowDown") keyLabel = "↓";
  else if (keyLabel === "ArrowLeft") keyLabel = "←";
  else if (keyLabel === "ArrowRight") keyLabel = "→";
  else if (keyLabel.length === 1) keyLabel = keyLabel.toUpperCase();

  tokens.push(keyLabel);
  return tokens;
}
