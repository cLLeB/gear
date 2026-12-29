// Commands an agent left running in the background (Claude Code's
// run_in_background), followed through the output file each one writes.

export interface BackgroundTask {
  id: string;
  command: string;
  /** The file the command's output goes to; it ends with "[exited with code N]". */
  path: string;
  startedAt: number;
  /** Exit code once it has ended, null while it runs. */
  exit: number | null;
  /** The last line it printed. */
  last: string;
}

/** The background task a finished Bash call started, from Claude Code's tool response. */
export function startedTask(update: unknown): { id: string; path: string } | null {
  const r = (update as { _meta?: { claudeCode?: { toolResponse?: { backgroundTaskId?: unknown; backgroundOutputPath?: unknown } } } } | null)?._meta?.claudeCode?.toolResponse;
  return typeof r?.backgroundTaskId === "string" && typeof r.backgroundOutputPath === "string" ? { id: r.backgroundTaskId, path: r.backgroundOutputPath } : null;
}

/** What an output file says: the exit code once the command has ended, and its last line. */
export function readOutput(text: string): { exit: number | null; last: string } {
  const end = /\[exited with code (-?\d+)\]\s*$/.exec(text);
  const body = end ? text.slice(0, end.index) : text;
  const last = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? "";
  return { exit: end ? Number(end[1]) : null, last: last.length > 200 ? `${last.slice(0, 199)}…` : last };
}
