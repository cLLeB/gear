// Runs tasks from .vscode/tasks.json: from "Run task…" in a terminal tab,
// and before or after debugging (preLaunchTask / postDebugTask) without one,
// their output in the debug console.

import { app } from "@/app/appBridge";
import { IS_WINDOWS } from "@/lib/platform";
import { native } from "@/modules/ai/lib/native";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { onTerminalOutputLines } from "@/modules/terminal/lib/outputTap";
import { commandForShell, shellDialect } from "./plan";
import type { ShellDialect } from "./types";
import { parseTasksJson, runSteps, runTree, type Step, type VsTask, withEnv } from "./vscodeTasks";

const PLATFORM = IS_WINDOWS ? "windows" : /Mac/.test(navigator.userAgent) ? "osx" : "linux";

/** The workspace's tasks.json tasks; none when it has no such file. Throws when the file can't be read as JSON. */
export async function loadVsTasks(root: string, file?: string): Promise<VsTask[]> {
  const base = root.replace(/[\\/]+$/, "");
  const r = await native.readFile(`${base}/.vscode/tasks.json`).catch(() => null);
  if (r?.kind !== "text") return [];
  return parseTasksJson(r.content, { workspaceFolder: base, file, pathSep: IS_WINDOWS ? "\\" : "/" }, PLATFORM);
}

/** A task's whole chain, in the order it runs, each task once. */
export function chainOf(step: Step): VsTask[] {
  const out: VsTask[] = [];
  const walk = (s: Step) => {
    for (const b of s.before) walk(b);
    if (s.task.command && !out.includes(s.task)) out.push(s.task);
  };
  walk(step);
  return out;
}

const cd = (dir: string, dialect: ShellDialect) => (dialect === "cmd" ? `cd /d "${dir}"` : dialect === "powershell" ? `Set-Location -LiteralPath '${dir.replace(/'/g, "''")}'` : `cd '${dir.replace(/'/g, "'\\''")}'`);

/** One line for a terminal: each task of the chain after the one before succeeded, in its own folder. */
export function chainCommand(chain: readonly VsTask[], startIn: string, dialect: ShellDialect): string {
  const windows = dialect !== "posix";
  let here = startIn;
  const steps: string[] = [];
  for (const t of chain) {
    if (t.cwd !== here) steps.push(cd(t.cwd, dialect));
    here = t.cwd;
    steps.push(withEnv(t, windows));
  }
  return commandForShell(steps.join(" && "), dialect);
}

/**
 * Run a task from the palette in a new terminal tab. Background tasks it
 * depends on (watchers, servers) get a tab of their own, since they never end.
 */
export function runVsTaskInTerminal(label: string, tasks: readonly VsTask[]): void {
  const chain = chainOf(runTree(label, tasks));
  if (!chain.length) return;
  const dialect = shellDialect(usePreferencesStore.getState().terminalShell || null);
  const last = chain[chain.length - 1];
  for (const t of chain) if (t.background && t !== last) app().openTerminal({ cwd: t.cwd, command: chainCommand([t], t.cwd, dialect) });
  const rest = chain.filter((t) => !t.background || t === last);
  app().openTerminal({ cwd: rest[0].cwd, command: chainCommand(rest, rest[0].cwd, dialect) });
}

type Log = (category: "console" | "stdout" | "stderr", text: string) => void;

/** How long a background task gets to say it's ready before debugging starts anyway. */
const READY_WAIT_MS = 120_000;

/**
 * Watches a terminal's lines for a background task's ready pattern. The
 * shell first echoes the command typed there (wrapped over several lines),
 * which may hold the very words, so lines count only once the echo is past.
 */
export class ReadyWatch {
  private readonly echo: string;
  private seen = "";
  private past = false;

  constructor(
    command: string,
    private readonly ready: RegExp,
  ) {
    this.echo = command.replace(/\s+/g, "");
  }

  /** Whether these lines, in order, say the task is ready. */
  push(lines: readonly string[]): boolean {
    for (const l of lines) {
      if (this.past) {
        if (this.ready.test(l)) return true;
        continue;
      }
      this.seen = (this.seen + l.replace(/\s+/g, "")).slice(-2 * this.echo.length - 256);
      this.past = this.seen.includes(this.echo);
    }
    return false;
  }

  /** The echo never showed (the shell doesn't echo, or drew it differently): every line counts from now. */
  pastEcho(): void {
    this.past = true;
  }
}

/** Start a background task in a terminal and wait until its output says it's ready (or a moment, without a pattern). */
async function startBackground(t: VsTask, log: Log): Promise<void> {
  const command = chainCommand([t], t.cwd, shellDialect(usePreferencesStore.getState().terminalShell || null));
  const watch = t.readyPattern ? new ReadyWatch(command, new RegExp(t.readyPattern)) : null;
  const before = app().activeTerminalLeaf();
  const early = new Map<number, string[]>();
  let leaf: number | null = null;
  let resolve: () => void = () => {};
  const done = new Promise<void>((r) => (resolve = r));
  const stop = onTerminalOutputLines((id, lines) => {
    if (leaf === null) early.set(id, [...(early.get(id) ?? []), ...lines]);
    else if (id === leaf && watch?.push(lines)) resolve();
  });
  log("console", `$ ${t.command}   (in a terminal tab: it keeps running)\n`);
  app().openTerminal({ cwd: t.cwd, command });
  try {
    for (let i = 0; i < 200 && leaf === null; i++) {
      await new Promise((r) => setTimeout(r, 25));
      const now = app().activeTerminalLeaf();
      if (now !== null && now !== before) leaf = now;
    }
    if (!watch || leaf === null) return void (await new Promise((r) => setTimeout(r, 1500)));
    if (watch.push(early.get(leaf) ?? [])) resolve();
    const noEcho = setTimeout(() => watch.pastEcho(), 5000);
    const timedOut = await Promise.race([done.then(() => false), new Promise<boolean>((r) => setTimeout(() => r(true), READY_WAIT_MS))]);
    clearTimeout(noEcho);
    if (timedOut) log("stderr", `"${t.label}" didn't say it was ready within ${READY_WAIT_MS / 1000} s; starting anyway\n`);
    else log("console", `"${t.label}" is ready\n`);
  } finally {
    stop();
  }
}

/** Run a task and what it depends on, for the debugger: throws when one fails, so debugging doesn't start on a failed build. */
export async function runVsTaskForDebug(label: string, root: string, log: Log, file?: string): Promise<void> {
  const tasks = await loadVsTasks(root, file);
  if (!tasks.length) throw new Error(`The launch configuration names the task "${label}", but there is no .vscode/tasks.json`);
  // One-shot commands run in PowerShell on Windows and sh elsewhere.
  const dialect: ShellDialect = IS_WINDOWS ? "powershell" : "posix";
  await runSteps(runTree(label, tasks), async (t) => {
    if (t.background) return startBackground(t, log);
    // PowerShell -Command exits 1 for any failure: pass the program's own code on.
    const line = chainCommand([t], t.cwd, dialect);
    const command = dialect === "powershell" ? `${line}; if (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }` : line;
    log("console", `$ ${t.command}\n`);
    const r = await native.runCommand(command, t.cwd, 600);
    if (r.stdout) log("stdout", r.stdout);
    if (r.stderr) log("stderr", r.stderr);
    if (r.exit_code !== 0) throw new Error(`The task "${t.label}" failed (exit code ${r.exit_code})`);
  });
}
