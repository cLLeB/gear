/**
 * Feeding a file to a run's stdin in the Run panel. POSIX shells and cmd have
 * `<`; PowerShell has no input redirection, and piping a file into a native
 * program there adds a BOM and re-encodes it. So on PowerShell the run goes
 * through `cmd /c`, which redirects byte for byte (and chains with `&&`, the
 * redirect applying to the run step).
 */

import { quoteShellPath } from "@/modules/terminal/lib/quoteShellPath";
import type { ShellDialect } from "./types";

/**
 * The command with stdin from `inputPath` (relative to the run's folder is
 * best). Null when PowerShell is the shell and the command has double quotes,
 * which `cmd /c` can't carry through PowerShell intact.
 */
export function withInputFile(command: string, inputPath: string, dialect: ShellDialect): string | null {
  const input = quoteShellPath(inputPath);
  if (dialect !== "powershell") return `${command} < ${input}`;
  if (command.includes('"') || input.includes('"')) return null;
  return `cmd /c "${command} < ${input}"`;
}

/** Files that look like program input, for the picker: .in and .txt next to the program, sample folders too. */
export function inputCandidates(names: string[]): string[] {
  return names
    .filter((n) => /\.(in|txt|input|dat)$/i.test(n) && !/^(output|expected|answer)/i.test(n.split("/").pop() ?? ""))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
