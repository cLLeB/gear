/**
 * The Run panel docked under the editor: whether it shows, how tall it is,
 * and what the last run in each space is doing. Runs used to take over the
 * window as their own terminal tab; the panel keeps the code in view.
 */

import { create } from "zustand";
import { explainExitCode } from "@/modules/tools/references";

export type RunStatus = "running" | "done" | "stopped";

/** The run options worth repeating (mirrors RunFileOptions). */
export type RepeatOptions = {
  args?: string;
  inputFile?: string;
  selection?: { code: string; startLine: number; endLine: number };
};

export type HistoryEntry = {
  file: string;
  label: string;
  args?: string;
  repeat?: RepeatOptions;
  status: RunStatus;
  exitCode: number | null;
  durationMs: number | null;
  finishedAt: number;
};

const HISTORY_MAX = 20;

/** The run just ended: newest first, one entry per distinct file + options. */
export function addHistory(history: HistoryEntry[], run: RunRecord): HistoryEntry[] {
  const entry: HistoryEntry = {
    file: run.file,
    label: run.label,
    args: run.args,
    repeat: run.repeat,
    status: run.status,
    exitCode: run.exitCode,
    durationMs: run.durationMs,
    finishedAt: Date.now(),
  };
  const key = (e: HistoryEntry) => JSON.stringify([e.file, e.repeat ?? null]);
  return [entry, ...history.filter((e) => key(e) !== key(entry))].slice(0, HISTORY_MAX);
}

export type RunRecord = {
  leafId: number;
  /** The file that was run, for Rerun. */
  file: string;
  /** Config name, e.g. "Python". */
  label: string;
  /** Program arguments the run was given, shown in the header. */
  args?: string;
  /** What the run was started with, so "Run again" repeats exactly it. */
  repeat?: RepeatOptions;
  command: string;
  startedAt: number;
  status: RunStatus;
  exitCode: number | null;
  durationMs: number | null;
  /** Commands still to finish before the run itself has (cd, env, program). */
  pending: number;
  /** Install hint when the shell could not find the program. */
  missing: string | null;
  /** A package the program failed to import, and how to install it. */
  install?: { package: string; command: string };
};

type RunDockState = {
  open: boolean;
  height: number;
  maximized: boolean;
  /** Run the panel's file again whenever a file is saved. */
  rerunOnSave: boolean;
  toggleRerunOnSave: () => void;
  /** Keyed by space id: each space has its own run terminal. */
  runs: Record<string, RunRecord>;
  /** Finished runs, newest first, across spaces. */
  history: HistoryEntry[];
  show: () => void;
  hide: () => void;
  toggleMaximized: () => void;
  setHeight: (px: number) => void;
  start: (spaceId: string, run: Omit<RunRecord, "status" | "exitCode" | "durationMs" | "missing">) => void;
  /** One submitted command finished in `leafId`; the last one ends the run. */
  commandFinished: (leafId: number, exitCode: number | null, durationMs: number | null, output: string | null) => void;
  /** No shell integration: the foreground program is simply gone. */
  settle: (leafId: number) => void;
  markStopping: (leafId: number) => void;
  forget: (spaceId: string) => void;
  setInstall: (leafId: number, install: { package: string; command: string } | undefined) => void;
};

const HEIGHT_KEY = "gear.run.dockHeight";
export const MIN_DOCK_HEIGHT = 96;
const DEFAULT_HEIGHT = 240;

function readHeight(): number {
  try {
    const n = Number(localStorage.getItem(HEIGHT_KEY));
    return Number.isFinite(n) && n >= MIN_DOCK_HEIGHT ? n : DEFAULT_HEIGHT;
  } catch {
    return DEFAULT_HEIGHT;
  }
}

/**
 * What to tell someone whose shell could not find the run's program. Matched
 * on the shell's own wording (bash/zsh, PowerShell, cmd) or exit 127.
 */
export function missingProgramHint(command: string, exitCode: number | null, output: string | null): string | null {
  const text = output ?? "";
  const notFound =
    exitCode === 127 ||
    exitCode === 9009 ||
    /command not found|is not recognized as (?:the name of )?a cmdlet|is not recognized as an internal or external command/i.test(text);
  if (!notFound) return null;
  const line = command.trim().replace(/^&\s+/, "");
  const quoted = /^(["'])(.*?)\1/.exec(line);
  const program = quoted ? quoted[2] : (line.split(/\s+/)[0] ?? "");
  const name = program.replace(/\\/g, "/").split("/").pop()!.toLowerCase().replace(/\.exe$/, "");
  return INSTALL_HINTS[name] ?? `“${name}” isn't installed or isn't on PATH. Install it, then restart Gear so new terminals see it.`;
}

/**
 * What a failing exit status means, when it says more than "the program
 * reported an error": crashes, signals, not-executable. Ordinary failure
 * codes (1, 2, anything program-specific) return null.
 */
export function crashNote(exitCode: number | null): string | null {
  if (exitCode === null || exitCode === 0 || exitCode === 1 || exitCode === 2) return null;
  const text = explainExitCode(exitCode);
  return /program-specific/.test(text) ? null : text;
}

/**
 * Just the program's output from the run terminal's text: what follows the
 * line where `command` was typed, minus the shell prompt that came back after
 * it. `buffer` comes with wrapped lines already joined, so a long prompt or
 * command is one line here.
 */
export function runOutputText(buffer: string, command: string): string {
  const lines = buffer.replace(/\r\n?/g, "\n").split("\n");
  const cmd = command.trim();
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (cmd && lines[i].includes(cmd)) {
      start = i;
      break;
    }
  }
  if (start < 0) return buffer.trim();
  const prompt = lines[start].slice(0, lines[start].indexOf(cmd)).trimEnd();
  const body = lines.slice(start + 1);
  while (body.length && (body[body.length - 1].trim() === "" || (prompt && body[body.length - 1].trimEnd() === prompt))) body.pop();
  return body.join("\n");
}

/** Windows crash codes read better in hex (0xC0000005) than as -1073741819. */
export function formatExitCode(code: number): string {
  const u = code >>> 0;
  return u >= 0xc0000000 || (code < 0 && u >= 0x40000000) ? `0x${u.toString(16).toUpperCase()}` : String(code);
}

const INSTALL_HINTS: Record<string, string> = {
  python: "Python isn't installed or isn't on PATH. Install it from python.org (tick “Add python.exe to PATH”), then restart Gear.",
  python3: "Python isn't installed. Install it from python.org or your package manager, then restart Gear.",
  py: "The Python launcher isn't installed. Install Python from python.org, then restart Gear.",
  node: "Node.js isn't installed. Install it from nodejs.org, then restart Gear.",
  npx: "Node.js isn't installed. Install it from nodejs.org, then restart Gear.",
  gcc: "No C compiler found. Install GCC (Windows: MSYS2 or MinGW-w64; macOS: xcode-select --install; Linux: build-essential), then restart Gear.",
  "g++": "No C++ compiler found. Install G++ (Windows: MSYS2 or MinGW-w64; macOS: xcode-select --install; Linux: build-essential), then restart Gear.",
  java: "Java isn't installed. Install a JDK 11 or newer (for example Temurin from adoptium.net), then restart Gear.",
  go: "Go isn't installed. Install it from go.dev, then restart Gear.",
  cargo: "Rust isn't installed. Install it with rustup from rustup.rs, then restart Gear.",
  dotnet: "The .NET SDK isn't installed. Install .NET 10 or newer from dot.net, then restart Gear.",
  ruby: "Ruby isn't installed. Install it from ruby-lang.org, then restart Gear.",
  php: "PHP isn't installed. Install it from php.net, then restart Gear.",
};

export const useRunDock = create<RunDockState>((set) => ({
  open: false,
  height: readHeight(),
  maximized: false,
  rerunOnSave: false,
  toggleRerunOnSave: () => set((s) => ({ rerunOnSave: !s.rerunOnSave })),
  runs: {},
  history: [],
  show: () => set({ open: true }),
  hide: () => set({ open: false, maximized: false }),
  toggleMaximized: () => set((s) => ({ maximized: !s.maximized, open: true })),
  setHeight: (px) => {
    const height = Math.max(MIN_DOCK_HEIGHT, Math.round(px));
    try {
      localStorage.setItem(HEIGHT_KEY, String(height));
    } catch {
      // per-viewer nicety only
    }
    set({ height });
  },
  start: (spaceId, run) =>
    set((s) => ({
      runs: {
        ...s.runs,
        [spaceId]: { ...run, status: "running", exitCode: null, durationMs: null, missing: null },
      },
    })),
  commandFinished: (leafId, exitCode, durationMs, output) =>
    set((s) => {
      const entry = Object.entries(s.runs).find(([, r]) => r.leafId === leafId && r.status === "running");
      if (!entry) return s;
      const [spaceId, run] = entry;
      const pending = run.pending - 1;
      // A failed cd or env line means the program never started.
      const failedEarly = pending > 0 && exitCode !== null && exitCode !== 0;
      if (pending > 0 && !failedEarly) return { runs: { ...s.runs, [spaceId]: { ...run, pending } } };
      const ended: RunRecord = {
        ...run,
        pending: 0,
        status: run.status === "running" ? "done" : run.status,
        exitCode,
        durationMs,
        missing: missingProgramHint(run.command, exitCode, output),
      };
      return { runs: { ...s.runs, [spaceId]: ended }, history: addHistory(s.history, ended) };
    }),
  settle: (leafId) =>
    set((s) => {
      const entry = Object.entries(s.runs).find(([, r]) => r.leafId === leafId && r.status === "running");
      if (!entry) return s;
      const [spaceId, run] = entry;
      const ended: RunRecord = { ...run, pending: 0, status: "done", durationMs: Date.now() - run.startedAt };
      return { runs: { ...s.runs, [spaceId]: ended }, history: addHistory(s.history, ended) };
    }),
  markStopping: (leafId) =>
    set((s) => {
      const entry = Object.entries(s.runs).find(([, r]) => r.leafId === leafId && r.status === "running");
      if (!entry) return s;
      const [spaceId, run] = entry;
      const ended: RunRecord = { ...run, pending: 0, status: "stopped", durationMs: Date.now() - run.startedAt };
      return { runs: { ...s.runs, [spaceId]: ended }, history: addHistory(s.history, ended) };
    }),
  setInstall: (leafId, install) =>
    set((s) => {
      const entry = Object.entries(s.runs).find(([, r]) => r.leafId === leafId);
      if (!entry) return s;
      const [spaceId, run] = entry;
      return { runs: { ...s.runs, [spaceId]: { ...run, install } } };
    }),
  forget: (spaceId) =>
    set((s) => {
      if (!(spaceId in s.runs)) return s;
      const { [spaceId]: _gone, ...runs } = s.runs;
      return { runs };
    }),
}));
