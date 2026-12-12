// Palette actions for running the focused file in ways F5 alone can't.

import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { basename } from "@/lib/toolkit/pathUtils";
import { getActiveEditor } from "@/modules/editor/lib/activeEditor";
import { inputBox } from "@/modules/quick-pick";
import type { TerminalActionDescriptor } from "@/modules/terminal";
import { getRunArgs, setRunArgs } from "./lib/runArgs";

function activeFile(): string | null {
  const path = getActiveEditor()?.path ?? null;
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

export const RUN_FILE_ACTIONS: TerminalActionDescriptor[] = [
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
