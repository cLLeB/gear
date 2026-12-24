// Declarative settings for opt-in/tunable features. One schema drives typed
// accessors, normalization of whatever is on disk, and the auto-generated
// "Features" settings tab — the way editors let extensions "contribute"
// settings — so a new feature adds one entry here instead of touching the
// store, the loader, the change map and a hand-written settings row.
//
// Values persist together under a single preferences key.

export type FeatureSection =
  | "Terminal"
  | "Terminal output"
  | "Commands"
  | "Editor"
  | "Git"
  | "Debug"
  | "Workspace";

export const FEATURE_SECTIONS: readonly FeatureSection[] = [
  "Terminal",
  "Terminal output",
  "Commands",
  "Editor",
  "Git",
  "Debug",
  "Workspace",
];

type Meta = {
  label: string;
  description: string;
  section: FeatureSection;
  min?: number;
  max?: number;
  /** For string settings with a fixed set of values. */
  options?: readonly { value: string; label: string }[];
  /** Render a string setting as a multi-line text area. */
  multiline?: boolean;
};

export const FEATURE_DEFAULTS = {
  "terminal.notifyLongCommands": true,
  "terminal.notifyLongCommandsSeconds": 10,
  "terminal.notifyIgnore": "vim nvim vi nano emacs less more man top htop btop ssh mosh tmux screen watch tail claude codex gemini",
  "terminal.problemMatchers": true,
  "terminal.problemToast": true,
  "terminal.detectServers": true,
  "terminal.nextCommand": false,
  "terminal.secretWarnings": true,
  "terminal.typoCorrection": true,
  "terminal.commandGuard": true,
  "terminal.commandGuardCaution": false,
  "terminal.pasteImages": true,
  "terminal.inlineImages": true,
  "window.globalHotkey": "",
  "terminal.restoreScrollback": true,
  "terminal.copyOnSelect": false,
  "terminal.rightClick": "menu",
  "editor.colorSwatches": true,
  "editor.todoHighlight": true,
  "editor.errorLens": true,
  "editor.suspiciousChars": true,
  "editor.rainbowBrackets": true,
  "theme.schedule": "",
  "editor.indentRainbow": false,
  "editor.stickyScroll": true,
  "editor.minimap": false,
  "editor.fontFamily": "",
  "editor.snippets": "[\n  { \"name\": \"Log JSON\", \"lang\": \"js\", \"body\": \"console.log(JSON.stringify(${1:value}, null, 2));\" }\n]",
  "editor.rulers": "",
  "editor.renderWhitespace": false,
  "editor.highlightTrailingWhitespace": false,
  "editor.gitGutter": true,
  "editor.aiEdits": true,
  "editor.nextEdit": true,
  "editor.linkedTags": true,
  "editor.usageCounts": true,
  "explorer.updateImports": true,
  "ai.keepAwake": true,
  "editor.inlayHints": true,
  "git.commitLint": "conventional",
  "debug.pythonPath": "",
  "debug.jsDebugPath": "",
  "debug.dlvPath": "",
  "debug.inlineValues": true,
  "terminal.programNotifications": true,
  "terminal.bell": "badge+flash",
  "terminal.triggers": "# One rule per line: <regex> => highlight[:color] | notify[:message] | bell\n# \\b(ERROR|FATAL|panic)\\b => highlight:red\n# /build (succeeded|failed)/i => notify:Build $1",
} satisfies Record<string, boolean | number | string>;

export type FeatureKey = keyof typeof FEATURE_DEFAULTS;
export type FeatureValues = { [K in FeatureKey]: (typeof FEATURE_DEFAULTS)[K] };

export const FEATURE_META: Record<FeatureKey, Meta> = {
  "terminal.copyOnSelect": {
    label: "Copy on select",
    description: "Copy text to the clipboard as soon as you select it in a terminal.",
    section: "Terminal",
  },
  "terminal.rightClick": {
    label: "Right-click in terminal",
    description: "What a right click does inside a terminal pane.",
    section: "Terminal",
    options: [
      { value: "menu", label: "Default (context menu)" },
      { value: "paste", label: "Paste" },
      { value: "copyPaste", label: "Copy selection, else paste" },
    ],
  },
  "terminal.restoreScrollback": {
    label: "Restore terminal contents after restart",
    description:
      "Save each terminal's scrollback (compressed, on this machine) and show it again when Gear reopens, with an offer to re-run commands that were still running. Private terminals are never saved.",
    section: "Terminal",
  },
  "terminal.inlineImages": {
    label: "Inline images",
    description: "Draw images that programs print with the Sixel or iTerm2 image protocols (img2sixel, chafa, imgcat, plotting libraries). Works on macOS and Linux; the Windows console layer currently removes image data before it reaches Gear. Applies to terminals opened afterwards.",
    section: "Terminal",
  },
  "ai.keepAwake": {
    label: "Keep the computer awake while an AI works",
    description: "Stops the computer from going to sleep by itself in the middle of an agent's work. The screen may still turn off, and an agent that waits for you doesn't count.",
    section: "Workspace",
  },
  "window.globalHotkey": {
    label: "Global show / hide hotkey",
    description: "A key combination that works in any app: it brings Gear to the front, or hides it when it is already in front (a drop-down terminal). For example Ctrl+` or Alt+Space. Leave empty for none.",
    section: "Terminal",
  },
  "terminal.pasteImages": {
    label: "Paste images and copied files as paths",
    description:
      "When the clipboard holds a screenshot or copied files instead of text, pasting inserts their file paths (a screenshot is saved to a temporary PNG). Claude Code, Codex and similar tools attach a pasted image path.",
    section: "Terminal",
  },
  "terminal.triggers": {
    label: "Triggers",
    description:
      "Regex rules applied to output as it arrives (iTerm2-style). highlight[:red|yellow|green|blue|purple|orange|#hex] colours matches in place, notify[:message] sends a notification ($1… insert groups), bell marks the tab. Lines starting with # are ignored; use /pattern/i for case-insensitive.",
    section: "Terminal output",
    multiline: true,
  },
  "terminal.bell": {
    label: "Terminal bell",
    description: "A bell (\\a) in a background pane marks its tab until you visit it; optionally flash the pane you're looking at.",
    section: "Terminal",
    options: [
      { value: "badge+flash", label: "Badge background tabs + flash" },
      { value: "badge", label: "Badge background tabs only" },
      { value: "off", label: "Off" },
    ],
  },
  "terminal.programNotifications": {
    label: "Allow programs to send notifications",
    description:
      "Honour OSC 9 (iTerm2), OSC 777 notify (rxvt/WezTerm) and OSC 99 (Kitty) notification requests: a toast when you're looking at the pane, a desktop notification otherwise. Rate-limited per pane.",
    section: "Terminal",
  },
  "git.commitLint": {
    label: "Commit message checks",
    description: "Hints under the commit box: Conventional Commits format, 72-character subject, imperative mood, blank line before the body.",
    section: "Git",
    options: [
      { value: "conventional", label: "Conventional Commits" },
      { value: "basic", label: "Basic hygiene only" },
      { value: "off", label: "Off" },
    ],
  },
  "explorer.updateImports": {
    label: "Update imports when files move",
    description: "Renaming or moving a file or folder in the explorer changes the imports that point to it, when its language server is on.",
    section: "Editor",
  },
  "editor.gitGutter": {
    label: "Git change markers",
    description: "Mark added, modified and deleted lines in the gutter compared with the staged version of the file.",
    section: "Git",
  },
  "editor.aiEdits": {
    label: "Show what the AI changed",
    description: "Files the AI edited show each change with the lines it replaced, to keep or undo.",
    section: "Editor",
  },
  "editor.linkedTags": {
    label: "Edit paired tags together",
    description: "Changing <div> changes its </div> too, in HTML, JSX, Vue, Svelte and Astro.",
    section: "Editor",
  },
  "editor.usageCounts": {
    label: "Usage counts",
    description: "Show above each function and class how often it is used, with a language server that can tell. Click to see where.",
    section: "Editor",
  },
  "editor.nextEdit": {
    label: "Predict the next edit",
    description: "With AI autocomplete on: after a change, suggest the one that follows from it elsewhere in the file. Tab goes there and applies it.",
    section: "Editor",
  },
  "editor.rulers": {
    label: "Vertical rulers",
    description: "Columns to draw guide lines at, e.g. 80, 100, 120. Leave empty for none.",
    section: "Editor",
  },
  "editor.renderWhitespace": {
    label: "Render whitespace",
    description: "Show spaces and tabs as faint dots and arrows.",
    section: "Editor",
  },
  "editor.highlightTrailingWhitespace": {
    label: "Highlight trailing whitespace",
    description: "Tint spaces and tabs at the end of lines.",
    section: "Editor",
  },
  "debug.pythonPath": {
    label: "Python interpreter",
    description: "Interpreter that runs debugpy (needs `pip install debugpy`). Empty = the project's .venv if present, else python3 / python on PATH.",
    section: "Debug",
  },
  "debug.jsDebugPath": {
    label: "js-debug server path",
    description: "Path to dapDebugServer.js from the js-debug-dap release (github.com/microsoft/vscode-js-debug/releases), used to debug Node.js.",
    section: "Debug",
  },
  "debug.dlvPath": {
    label: "Delve path",
    description: "Path to dlv for Go debugging. Empty = dlv on PATH or in ~/go/bin.",
    section: "Debug",
  },
  "debug.inlineValues": {
    label: "Inline variable values",
    description: "While paused, show the current values of local variables at the end of the lines that use them.",
    section: "Debug",
  },
  "theme.schedule": {
    label: "Light theme schedule",
    description: 'Switch to the light theme during this window and dark otherwise, e.g. "07:00-19:00". Leave empty to keep the theme mode you picked.',
    section: "Editor",
  },
  "editor.rainbowBrackets": {
    label: "Rainbow brackets",
    description: "Colour matching (), [] and {} by nesting depth and underline unmatched brackets.",
    section: "Editor",
  },
  "editor.indentRainbow": {
    label: "Indentation rainbow",
    description: "Tint each indentation level a different colour (handy for YAML and Python).",
    section: "Editor",
  },
  "editor.fontFamily": {
    label: "Editor font",
    description: "Font for code, or several separated by commas in order of preference, e.g. Cascadia Code, Consolas. Leave empty to let Gear pick an installed one.",
    section: "Editor",
  },
  "editor.stickyScroll": {
    label: "Sticky scroll",
    description: "Pin the enclosing function / class / heading lines to the top while scrolling; click one to jump to it.",
    section: "Editor",
  },
  "editor.minimap": {
    label: "Minimap",
    description: "Show a zoomed-out strip of the file on the right edge of the editor; click or drag it to scroll.",
    section: "Editor",
  },
  "editor.snippets": {
    label: "Snippets",
    description: 'Your snippets, as JSON: [{ "name": "…", "prefix": "what you type before Tab", "lang": "js|py|rs|go|…" (optional), "body": "text with ${1:placeholders}, ${2} and $CURRENT_YEAR" }]. The project\'s .vscode/*.code-snippets and your VS Code snippets work too.',
    section: "Editor",
    multiline: true,
  },
  "editor.suspiciousChars": {
    label: "Flag invisible and look-alike characters",
    description: "Underline bidi control characters (\"Trojan Source\"), zero-width characters, unusual spaces and Cyrillic/Greek letters hiding inside Latin words.",
    section: "Editor",
  },
  "editor.todoHighlight": {
    label: "Highlight TODO comments",
    description: "Colour TODO, FIXME, BUG, HACK, XXX and NOTE tags in comments so they stand out.",
    section: "Editor",
  },
  "editor.errorLens": {
    label: "Inline problems",
    description:
      "Print each line's most serious error or warning at the end of the line and tint the line, so you can read problems without hovering.",
    section: "Editor",
  },
  "editor.colorSwatches": {
    label: "Colour swatches",
    description: "Show a swatch before CSS colour literals (#hex, rgb(), hsl()); click it to convert between notations.",
    section: "Editor",
  },
  "editor.inlayHints": {
    label: "Inlay hints",
    description:
      "Show parameter names and inferred types inline, as reported by the language server (TypeScript, Rust, Go, C/C++ and others).",
    section: "Editor",
  },
  "terminal.commandGuard": {
    label: "Confirm destructive commands",
    description:
      "Before Gear submits a command (input bar, workflows, rerun, corrections) that could wipe data — rm -rf ~, force-pushing main, DROP DATABASE, mkfs, dd to a disk — ask first.",
    section: "Commands",
  },
  "terminal.commandGuardCaution": {
    label: "Also confirm risky-but-scoped commands",
    description:
      "Extend confirmation to recursive deletes, git reset --hard, git clean, curl | sh, docker prune and similar.",
    section: "Commands",
  },
  "terminal.typoCorrection": {
    label: "Suggest corrections for mistyped commands",
    description:
      "After \"command not found\" or an unknown subcommand (git, npm, cargo, docker, kubectl…), offer the likely intended command, ready to run.",
    section: "Commands",
  },
  "terminal.nextCommand": {
    label: "Suggest the next command with AI",
    description:
      "When a command ends, the AI guesses what you will run next and shows it in the empty command line and the status bar; → or a click takes it. Each command sends your recent commands and the end of the last output (without secrets) to the small model of your AI provider.",
    section: "Commands",
  },
  "terminal.secretWarnings": {
    label: "Warn when secrets are printed",
    description:
      "Detect API keys, tokens, private keys and credentialed database URLs in terminal output and offer to clear the scrollback before it is shared or sent to AI.",
    section: "Terminal output",
  },
  "terminal.detectServers": {
    label: "Offer to preview local dev servers",
    description:
      "When a program prints a local URL or says it is listening on a port (Vite, Next, Django, uvicorn, Rails…), offer to open it in a preview tab.",
    section: "Terminal output",
  },
  "terminal.problemMatchers": {
    label: "Detect problems in command output",
    description:
      "Recognise compiler, linter and test failures (tsc, eslint, rustc, gcc/clang, go, mypy, pytest, Python tracebacks, Node stacks) so you can jump to them.",
    section: "Terminal output",
  },
  "terminal.problemToast": {
    label: "Show a toast when a failed command reports problems",
    description: "Offers to open the first error right away.",
    section: "Terminal output",
  },
  "terminal.notifyLongCommands": {
    label: "Notify when long commands finish",
    description:
      "Send a desktop notification when a command that ran longer than the threshold finishes while Gear is in the background or its tab is hidden.",
    section: "Commands",
  },
  "terminal.notifyLongCommandsSeconds": {
    label: "Long command threshold (seconds)",
    description: "Commands shorter than this never notify.",
    section: "Commands",
    min: 1,
    max: 86_400,
  },
  "terminal.notifyIgnore": {
    label: "Never notify for",
    description:
      "Space-separated program names. Interactive programs run for as long as you use them, so finishing them is not news.",
    section: "Commands",
  },
};

/** Coerce stored values onto the schema: wrong types and unknown keys fall back. */
export function normalizeFeatureSettings(raw: unknown): FeatureValues {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = { ...FEATURE_DEFAULTS } as Record<FeatureKey, unknown>;
  for (const key of Object.keys(FEATURE_DEFAULTS) as FeatureKey[]) {
    const value = src[key];
    const def = FEATURE_DEFAULTS[key];
    if (typeof value !== typeof def) continue;
    if (typeof def === "number") {
      if (!Number.isFinite(value as number)) continue;
      const meta = FEATURE_META[key];
      let n = value as number;
      if (meta.min !== undefined) n = Math.max(meta.min, n);
      if (meta.max !== undefined) n = Math.min(meta.max, n);
      out[key] = n;
    } else if (typeof def === "string" && FEATURE_META[key].options) {
      const ok = FEATURE_META[key].options!.some((o) => o.value === value);
      out[key] = ok ? value : def;
    } else {
      out[key] = value;
    }
  }
  return out as FeatureValues;
}

/** Settings matching a search query, grouped by section in schema order. */
export function searchFeatureSettings(query: string): Array<{ section: FeatureSection; keys: FeatureKey[] }> {
  const q = query.trim().toLowerCase();
  const terms = q ? q.split(/\s+/) : [];
  return FEATURE_SECTIONS.map((section) => ({
    section,
    keys: (Object.keys(FEATURE_META) as FeatureKey[]).filter((key) => {
      const meta = FEATURE_META[key];
      if (meta.section !== section) return false;
      const hay = `${meta.label} ${meta.description} ${key} ${section}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    }),
  })).filter((g) => g.keys.length > 0);
}
