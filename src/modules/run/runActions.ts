// Palette actions for running the focused file in ways F5 alone can't.

import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { basename } from "@/lib/toolkit/pathUtils";
import { getVisibleEditor } from "@/modules/editor/lib/activeEditor";
import { inputBox } from "@/modules/quick-pick";
import type { TerminalActionDescriptor } from "@/modules/terminal";
import { activeFilePath } from "./lib/activeFile";
import { getRunArgs, setRunArgs } from "./lib/runArgs";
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
  const startLine = state.doc.lineAt(range.from).number;
  const endLine = state.doc.lineAt(range.empty ? range.from : Math.max(range.from, range.to - 1)).number;
  const code = range.empty ? state.doc.line(startLine).text : state.sliceDoc(range.from, range.to);
  if (!code.trim()) return void toast.info("Nothing to run on this line");
  await app().runActiveFile({ selection: { code, startLine, endLine } });
}

export const RUN_FILE_ACTIONS: TerminalActionDescriptor[] = [
  {
    id: "run.selection",
    label: "Run: Run selected code (or the current line)",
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
