// VS Code's .vscode/tasks.json: its tasks in "Run task…", and the ones a
// launch configuration names (preLaunchTask / postDebugTask) run around
// debugging. Pure: text in, commands out, so it is fully testable.

import { parseJson5 } from "@/lib/lang/json5";
import { quoteShellArg, shellWord } from "@/lib/shellQuote";
import { substitute, type VarContext } from "@/modules/debug/launchConfig";

export type Platform = "windows" | "linux" | "osx";

export interface VsTask {
  label: string;
  /** What runs, for the user's shell (PowerShell on Windows). Empty for a task that only runs others. */
  command: string;
  cwd: string;
  env: Record<string, string>;
  dependsOn: string[];
  /** dependsOrder "sequence": one after the other, else all at once. */
  sequence: boolean;
  /** Keeps running (a watcher): ready once its output matches `readyPattern`. */
  background: boolean;
  readyPattern: string | null;
  group: "build" | "test" | null;
  /** The default task of its group (Run build task). */
  isDefault: boolean;
  /** Why it can't run, for a task type Gear doesn't know. */
  unsupported?: string;
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Known background problem matchers: the line that says a watcher is done with a pass. */
const READY: Record<string, string> = {
  "$tsc-watch": "(?:Compilation complete\\.|Found \\d+ errors?\\.) Watching for file changes",
  "$esbuild-watch": "\\[watch\\] build finished",
};

function readyPatternOf(matcher: unknown): string | null {
  for (const m of Array.isArray(matcher) ? matcher : [matcher]) {
    if (typeof m === "string" && READY[m]) return READY[m];
    const ends = obj(obj(m)?.background)?.endsPattern;
    const p = str(ends) ?? str(obj(ends)?.regexp);
    if (p) return p;
  }
  return null;
}

/** An arg as VS Code takes it: a string, or { value, quoting }. */
function argValue(a: unknown): string | null {
  if (typeof a === "string") return a;
  const v = obj(a)?.value;
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.filter((x) => typeof x === "string").join(" ");
  return null;
}

/** Args a shell task means as shell syntax: they stay as they are. */
const OPERATOR = /^(?:&&|\|\||\||;|&|\d?>>?|<|2>&1)$/;
/** Plain words: paths, flags, globs. PowerShell reads a comma as an array, so it isn't plain there. */
const PLAIN = { windows: /^[\w@%+=:.\\/*?~-]+$/, posix: /^[\w@%+=:.,/*?~[\]-]+$/ };

/** A shell task's arg: operators and plain words as they are, anything else quoted (parentheses, quotes, spaces). */
const shellArg = (a: string, windows: boolean) => (OPERATOR.test(a) || PLAIN[windows ? "windows" : "posix"].test(a) ? a : quoteShellArg(a, windows));

function processCommand(exe: string, args: string[], windows: boolean): string {
  const call = windows && !/^[\w.:\\/-]+$/.test(exe) ? `& ${quoteShellArg(exe, true)}` : shellWord(exe, windows);
  return [call, ...args.map((a) => shellWord(a, windows))].join(" ");
}

function labelOf(t: Raw): string | undefined {
  const label = str(t.label) ?? str(t.taskName);
  if (label) return label;
  switch (t.type) {
    case "npm":
      return str(t.script) && `npm: ${t.script}`;
    case "typescript":
      return `tsc: ${t.option === "watch" ? "watch" : "build"} - ${str(t.tsconfig) ?? "tsconfig.json"}`;
    case "cargo":
      return str(t.command) && `rust: cargo ${t.command}`;
    default:
      return str(t.command);
  }
}

/** The command line of one task, or why Gear can't run it. */
function commandOf(t: Raw, windows: boolean): { command: string } | { unsupported: string } {
  const args = (Array.isArray(t.args) ? t.args : []).map(argValue).filter((a): a is string => a !== null);
  const command = argValue(t.command);
  switch (t.type ?? "process") {
    case "shell":
      return { command: [command ?? "", ...args.map((a) => shellArg(a, windows))].filter(Boolean).join(" ") };
    case "process":
    case "cppbuild":
      return command ? { command: processCommand(command, args, windows) } : { command: "" };
    case "npm":
      return str(t.script) ? { command: `npm run ${shellWord(String(t.script), windows)}` } : { unsupported: "an npm task without a script" };
    case "typescript":
      return { command: `npx tsc -p ${shellWord(str(t.tsconfig) ?? "tsconfig.json", windows)}${t.option === "watch" ? " --watch" : ""}` };
    case "cargo":
      return command ? { command: ["cargo", command, ...args.map((a) => shellWord(a, windows))].join(" ") } : { unsupported: "a cargo task without a command" };
    default:
      return { unsupported: `tasks of type "${String(t.type)}" (they come from a VS Code extension)` };
  }
}

/** One level of a task with its OS-specific part laid over it. */
function forPlatform(t: Raw, platform: Platform): Raw {
  const os = obj(t[platform]);
  if (!os) return t;
  return { ...t, ...os, options: { ...obj(t.options), ...obj(os.options), env: { ...obj(obj(t.options)?.env), ...obj(obj(os.options)?.env) } } };
}

/** The tasks of a tasks.json, with ${variables} filled in. Throws on a file that isn't JSON(C). */
export function parseTasksJson(text: string, ctx: VarContext, platform: Platform): VsTask[] {
  const doc = forPlatform(obj(parseJson5(text)) ?? {}, platform);
  const windows = platform === "windows";
  const top = obj(doc.options) ?? {};
  const out: VsTask[] = [];
  for (const raw of Array.isArray(doc.tasks) ? doc.tasks : []) {
    const base = obj(raw);
    if (!base) continue;
    const t = substitute(forPlatform({ ...base, options: { ...top, ...obj(base.options), env: { ...obj(top.env), ...obj(obj(base.options)?.env) } } }, platform), ctx);
    const label = labelOf(t);
    if (!label) continue;
    const opts = obj(t.options) ?? {};
    const env = Object.fromEntries(Object.entries(obj(opts.env) ?? {}).filter((e): e is [string, string] => typeof e[1] === "string"));
    const group = typeof t.group === "string" ? t.group : str(obj(t.group)?.kind);
    const deps = typeof t.dependsOn === "string" ? [t.dependsOn] : Array.isArray(t.dependsOn) ? t.dependsOn.filter((d): d is string => typeof d === "string") : [];
    const cmd = commandOf(t, windows);
    const cwd = str(opts.cwd) ?? (t.type === "npm" && str(t.path) ? `${ctx.workspaceFolder.replace(/[\\/]+$/, "")}/${String(t.path).replace(/[\\/]+$/, "")}` : ctx.workspaceFolder);
    out.push({
      label,
      command: "command" in cmd ? cmd.command : "",
      cwd,
      env,
      dependsOn: deps,
      sequence: t.dependsOrder === "sequence",
      background: t.isBackground === true || (t.type === "typescript" && t.option === "watch"),
      readyPattern: readyPatternOf(t.problemMatcher) ?? (t.type === "typescript" && t.option === "watch" ? READY["$tsc-watch"] : null),
      group: group === "build" || group === "test" ? group : null,
      isDefault: obj(t.group)?.isDefault === true || typeof obj(t.group)?.isDefault === "string",
      ...("unsupported" in cmd ? { unsupported: cmd.unsupported } : {}),
    });
  }
  return out;
}

/** A command that sets the task's environment first, for the user's shell. */
export function withEnv(task: Pick<VsTask, "command" | "env">, windows: boolean): string {
  const env = Object.entries(task.env);
  if (!env.length) return task.command;
  if (windows) return `${env.map(([k, v]) => `$env:${k}=${quoteShellArg(v, true)}; `).join("")}${task.command}`;
  return `env ${env.map(([k, v]) => `${k}=${quoteShellArg(v, false)}`).join(" ")} ${task.command}`;
}

/** A task to run, after what it depends on: one by one, or all at once. */
export interface Step {
  task: VsTask;
  before: Step[];
  together: boolean;
}

/** What running `label` means. Throws on a missing task, a loop, or a task Gear can't run. */
export function runTree(label: string, tasks: readonly VsTask[], path: string[] = []): Step {
  if (path.includes(label)) throw new Error(`Tasks depend on each other in a loop: ${[...path, label].join(" → ")}`);
  const task = tasks.find((t) => t.label === label);
  if (!task) throw new Error(`No task named "${label}" in .vscode/tasks.json`);
  if (task.unsupported) throw new Error(`"${label}" can't run in Gear: it is one of ${task.unsupported}`);
  return { task, before: task.dependsOn.map((d) => runTree(d, tasks, [...path, label])), together: !task.sequence };
}

/** Runs a tree with `exec`, each task once even when several need it. */
export async function runSteps(step: Step, exec: (t: VsTask) => Promise<void>, started = new Map<string, Promise<void>>()): Promise<void> {
  const known = started.get(step.task.label);
  if (known) return known;
  const run = (async () => {
    if (step.together) await Promise.all(step.before.map((b) => runSteps(b, exec, started)));
    else for (const b of step.before) await runSteps(b, exec, started);
    if (step.task.command) await exec(step.task);
  })();
  started.set(step.task.label, run);
  return run;
}
