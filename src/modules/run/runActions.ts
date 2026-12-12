// Palette actions for running the focused file in ways F5 alone can't.

import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { IS_WINDOWS } from "@/lib/platform";
import { basename } from "@/lib/toolkit/pathUtils";
import { getVisibleEditor } from "@/modules/editor/lib/activeEditor";
import { native } from "@/modules/ai/lib/native";
import { inputBox, quickPickWithCustom } from "@/modules/quick-pick";
import type { TerminalActionDescriptor } from "@/modules/terminal";
import { activeFilePath } from "./lib/activeFile";
import { inputCandidates } from "./lib/inputFile";
import { cellAt } from "./lib/selection";
import { isStoreStub } from "./lib/interpreter";
import { getRunArgs, setRunArgs } from "./lib/runArgs";
import { SAMPLE_DIRS } from "./lib/samples";
import { testAgainstSamples } from "./sampleTests";

function activeFile(): string | null {
  const path = activeFilePath();
  if (!path) toast.error("Open the file you want to run first");
  return path;
}

async function runWithArguments(): Promise<void> {
  const path = activeFile();
  if (!path) return;
  const args = await inputBox({
    title: `Run ${basename(path)} with arguments`,
    value: getRunArgs(path),
    placeholder: "--input data.txt --verbose",
    prompt: "Typed as you would in the shell. Kept for this file's later runs (F5) until cleared.",
  });
  if (args === undefined) return;
  setRunArgs(path, args);
  await app().runActiveFile({ args });
}

function clearArguments(): void {
  const path = activeFile();
  if (!path) return;
  if (!getRunArgs(path)) return void toast.info(`${basename(path)} has no saved arguments`);
  setRunArgs(path, "");
  toast.success(`Cleared the arguments for ${basename(path)}`);
}

/** Run the editor's selection (or its current line) with the file's interpreter. */
export async function runSelection(): Promise<void> {
  const ed = getVisibleEditor();
  if (!ed?.path) return void toast.error("Select some code in a Python or JavaScript file first");
  const { state } = ed.view;
  const range = state.selection.main;
  let startLine = state.doc.lineAt(range.from).number;
  let endLine = state.doc.lineAt(range.empty ? range.from : Math.max(range.from, range.to - 1)).number;
  let code = range.empty ? state.doc.line(startLine).text : state.sliceDoc(range.from, range.to);
  // Nothing selected in a file with # %% cells: run the cell the cursor is in.
  const cell = range.empty ? cellAt(state.doc.toString().split(/\r?\n/), startLine) : null;
  if (cell) {
    ({ startLine, endLine } = cell);
    code = state.sliceDoc(state.doc.line(startLine).from, state.doc.line(endLine).to);
  }
  if (!code.trim()) return void toast.info("Nothing to run on this line");
  await app().runActiveFile({ selection: { code, startLine, endLine } });
}

const lastInput = new Map<string, string>();

/** Run the file in the Run panel with stdin read from a file next to it. */
async function runWithInputFile(): Promise<void> {
  const path = activeFile();
  if (!path) return;
  const dir = path.replace(/[\\/][^\\/]*$/, "");
  const top = await native.readDirAll(dir).catch(() => []);
  const names = top.filter((e) => e.kind !== "dir").map((e) => e.name);
  for (const sub of top.filter((e) => e.kind === "dir" && SAMPLE_DIRS.includes(e.name.toLowerCase()))) {
    const inner = await native.readDirAll(`${dir}/${sub.name}`).catch(() => []);
    for (const e of inner) if (e.kind !== "dir") names.push(`${sub.name}/${e.name}`);
  }
  const candidates = inputCandidates(names);
  const previous = lastInput.get(path);
  const ordered = previous && candidates.includes(previous) ? [previous, ...candidates.filter((c) => c !== previous)] : candidates;
  const pick = await quickPickWithCustom(
    ordered.map((c) => ({ label: c, description: c === previous ? "used last time" : "", value: c })),
    { title: `Feed which file to ${basename(path)}'s input?`, emptyText: "No .in or .txt files here — type a path", allowCustom: true },
  );
  if (!pick) return;
  const rel = "value" in pick ? pick.value : pick.custom.trim();
  if (!rel) return;
  lastInput.set(path, rel);
  const abs = /^([A-Za-z]:[\\/]|\/)/.test(rel) ? rel : `${dir}/${rel}`;
  await app().runActiveFile({ inputFile: abs });
}

/** Create .venv with a real Python (never the Store alias) and install requirements.txt into it. */
export async function setUpVenv(): Promise<void> {
  const file = activeFilePath();
  const root = app().workspaceRoot() ?? (file ? file.replace(/[\\/][^\\/]*$/, "") : null);
  if (!root) return void toast.error("Open a folder first");
  const names = (await native.readDirAll(root).catch(() => [])).map((e) => e.name);
  const which = (c: string) => invoke<string | null>("lsp_detect", { command: c }).catch(() => null);
  const python = await (async () => {
    const p = await which("python");
    if (p && !(IS_WINDOWS && isStoreStub(p))) return "python";
    if (await which(IS_WINDOWS ? "py" : "python3")) return IS_WINDOWS ? "py" : "python3";
    return null;
  })();
  if (!python) return void toast.error("No Python found", { description: "Install Python from python.org (tick “Add python.exe to PATH”), then restart Gear." });
  const venvPython = IS_WINDOWS ? ".\\.venv\\Scripts\\python.exe" : ".venv/bin/python";
  const steps: string[] = [];
  if (names.includes(".venv")) {
    if (!names.includes("requirements.txt")) return void toast.info("This project already has a .venv");
  } else {
    steps.push(`${python} -m venv .venv`);
  }
  if (names.includes("requirements.txt")) steps.push(`${venvPython} -m pip install -r requirements.txt`);
  const command = IS_WINDOWS ? steps.reduceRight((rest, step) => `${step}; if ($?) { ${rest} }`) : steps.join(" && ");
  app().openTerminal({ cwd: root, command });
  toast.success(names.includes(".venv") ? "Installing requirements.txt into .venv" : "Creating .venv", { description: "Run (F5) uses it automatically from now on." });
}

export const RUN_FILE_ACTIONS: TerminalActionDescriptor[] = [
  {
    id: "run.setUpVenv",
    label: "Run: Set up a Python virtualenv for this project (.venv + requirements)",
    keywords: ["venv", "virtualenv", "pip", "requirements.txt", "python", "environment", "install"],
    run: () => void setUpVenv(),
  },
  {
    id: "run.withInput",
    label: "Run: Run this file with an input file…",
    keywords: ["stdin", "redirect", "<", "input", ".in", "test data", "competitive"],
    run: () => void runWithInputFile(),
  },
  {
    id: "run.selection",
    label: "Run: Run selected code (or the current line or # %% cell)",
    keywords: ["selection", "line", "repl", "snippet", "execute", "python", "javascript", "shift enter"],
    run: () => void runSelection(),
  },
  {
    id: "run.testSamples",
    label: "Run: Test this file against its sample input/output",
    keywords: ["judge", "stdin", "expected", "competitive", "contest", "exercise", "check", "cases", ".in", ".out"],
    run: () => void testAgainstSamples(),
  },
  {
    id: "run.withArgs",
    label: "Run: Run this file with arguments…",
    keywords: ["argv", "args", "parameters", "command line", "sys.argv", "process.argv", "flags"],
    run: () => void runWithArguments(),
  },
  {
    id: "run.clearArgs",
    label: "Run: Clear this file's saved arguments",
    keywords: ["argv", "args", "reset", "forget"],
    run: clearArguments,
  },
];
