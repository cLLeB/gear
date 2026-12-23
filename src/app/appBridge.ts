// A narrow, late-bound handle on App-level capabilities (opening tabs, finding
// the focused terminal, the workspace root). Feature modules — palette actions,
// terminal intelligence, workflows — call through here instead of threading
// more props and callbacks through App.tsx. App registers the live
// implementation on mount; until then every call is a safe no-op.

import type { Tab } from "@/modules/tabs";
import type { PaneNode, SplitDir } from "@/modules/terminal/lib/panes";

export interface OpenTerminalOptions {
  cwd?: string | null;
  /** Submitted once the shell is ready. */
  command?: string;
}

export interface AppBridge {
  /** `line` and `column` are 1-based; the column is ignored without a line. */
  openFile: (path: string, line?: number, column?: number) => void;
  /** Shows a file at a line in the tab for passing looks, and leaves the keyboard where it is. */
  showFile: (path: string, line: number) => void;
  openTerminal: (options?: OpenTerminalOptions) => void;
  openPreview: (url: string) => void;
  /** Leaf id of the active pane when the active tab is a terminal. */
  activeTerminalLeaf: () => number | null;
  /** Explorer root, else launch dir, else home. */
  workspaceRoot: () => string | null;
  /** Cwd of the active terminal pane, falling back to the workspace root. */
  activeCwd: () => string | null;
  tabs: () => Tab[];
  activeTabId: () => number;
  activateTab: (id: number) => void;
  /** Opens a file in a tab of its own and returns the tab's id; `raw` shows Markdown as text. */
  openTab: (path: string, raw?: boolean) => number | null;
  /** Puts the keyboard in the active tab. */
  focusActiveTab: () => void;
  /** Renames the active tab (empty string clears the custom title). */
  renameTab: (id: number, title: string) => void;
  /** Reopen the n-th most recently closed tab; false when there is none. */
  reopenClosedTab: (index?: number) => boolean;
  /** Open one file's diff at a commit (the git-history file view). */
  openCommitFileDiff: (input: {
    repoRoot: string;
    sha: string;
    shortSha: string;
    subject: string;
    path: string;
    originalPath: string | null;
  }) => void;
  /** Open a new terminal tab from a layout template; returns leaf ids in tree order. */
  openTerminalLayout: (template: PaneNode, title: string) => number[];
  /** Replace a terminal tab's pane layout (same leaves, new arrangement). */
  setPaneTree: (tabId: number, tree: PaneNode) => void;
  /** Move a pane into a new tab of its own; returns that tab's id. */
  breakPaneToTab: (leafId: number) => number | null;
  /** Move every pane of one terminal tab into another as a split. */
  joinTabInto: (srcTabId: number, dstTabId: number, dir?: SplitDir) => boolean;
  /** Split the active terminal pane and (optionally) run a command in the new pane. */
  splitAndRun: (dir: SplitDir, command?: string) => boolean;
  /** Save and run the focused editor's file; false when no file is focused. */
  runActiveFile: (options?: { args?: string; selection?: { code: string; startLine: number; endLine: number }; inputFile?: string }) => Promise<boolean>;
  /** How the Run button would run `path` (command, cwd, env), or null. */
  resolveRun: (path: string) => Promise<{ command: string; cwd: string; env: Record<string, string> } | null>;
  /** Save the focused editor tab, if it is one. */
  saveActiveEditor: () => Promise<void>;
  /** Reload every browser-pane tab whose address starts with `prefix`; returns how many. */
  reloadPreviews: (prefix: string) => number;
}

const noop: AppBridge = {
  openFile: () => {},
  showFile: () => {},
  openTerminal: () => {},
  openPreview: () => {},
  activeTerminalLeaf: () => null,
  workspaceRoot: () => null,
  activeCwd: () => null,
  tabs: () => [],
  activeTabId: () => -1,
  activateTab: () => {},
  openTab: () => null,
  focusActiveTab: () => {},
  renameTab: () => {},
  setPaneTree: () => {},
  reopenClosedTab: () => false,
  openCommitFileDiff: () => {},
  openTerminalLayout: () => [],
  breakPaneToTab: () => null,
  joinTabInto: () => false,
  splitAndRun: () => false,
  runActiveFile: async () => false,
  resolveRun: async () => null,
  saveActiveEditor: async () => {},
  reloadPreviews: () => 0,
};

let bridge: AppBridge = noop;

export function registerAppBridge(impl: AppBridge): () => void {
  bridge = impl;
  return () => {
    if (bridge === impl) bridge = noop;
  };
}

export function app(): AppBridge {
  return bridge;
}

/**
 * Path of the file shown in the tab in front: an editor, a Markdown preview or the log viewer.
 * Null when the front tab is not a file (a terminal, a tool tab), so callers can fall back to
 * the last editor the user was in.
 */
export function frontFilePath(): string | null {
  const tab = bridge.tabs().find((t) => t.id === bridge.activeTabId());
  if (!tab || (tab.kind !== "editor" && tab.kind !== "markdown")) return null;
  const path = tab.path.startsWith("gear-log://") ? tab.path.slice("gear-log://".length) : tab.path;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(path) ? null : path;
}
