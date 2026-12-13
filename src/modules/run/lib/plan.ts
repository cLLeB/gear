/**
 * Pure decisions the run executor needs: which terminal hosts the run, and
 * what gets typed into it. Kept free of React and of the PTY so the reuse,
 * working-directory and environment rules are testable on their own.
 */

import { IS_WINDOWS } from "@/lib/platform";
import { quoteShellPath } from "@/modules/terminal/lib/quoteShellPath";
import type { Tab, TerminalTab } from "@/modules/tabs";
import type { RunSpec, ShellDialect } from "./types";

export type RunTargetPlan = {
  tabs: Tab[];
  tabId: number;
  leafId: number;
  /** True when the terminal was just created and has no shell yet. */
  created: boolean;
};

const isRunTerminal = (tab: Tab, spaceId: string): tab is TerminalTab =>
  tab.kind === "terminal" && tab.run === true && tab.spaceId === spaceId;

/**
 * Find this space's run terminal, or lay out a new one. Runs never borrow an
 * ordinary terminal: the user's own shell keeps its history and its foreground
 * process, and a re-run always knows exactly which shell to interrupt.
 */
export function planRunTarget(
  tabs: Tab[],
  spaceId: string,
  allocId: () => number,
  spec: RunSpec,
): RunTargetPlan {
  const existing = tabs.find((tab) => isRunTerminal(tab, spaceId));
  if (existing) {
    const target = existing as TerminalTab;
    // A restored tab is cold until activated; running is an activation.
    const tabsOut = target.cold
      ? tabs.map((tab) => {
          if (tab.id !== target.id) return tab;
          const { cold: _cold, ...warm } = tab as TerminalTab;
          return warm as Tab;
        })
      : tabs;
    return {
      tabs: tabsOut,
      tabId: target.id,
      leafId: target.activeLeafId,
      created: false,
    };
  }

  const tabId = allocId();
  const leafId = allocId();
  const tab = {
    id: tabId,
    kind: "terminal",
    spaceId,
    title: "Run",
    run: true,
    cwd: spec.cwd,
    paneTree: { kind: "leaf", id: leafId, cwd: spec.cwd },
    activeLeafId: leafId,
  } satisfies TerminalTab & { spaceId: string };

  return { tabs: [...tabs, tab], tabId, leafId, created: true };
}

/**
 * Which syntax a shell wants for `set VAR`. Matched on the executable name so
 * a directory that merely contains "cmd" cannot flip the dialect.
 */
export function shellDialect(shellPath: string | null): ShellDialect {
  // No explicit shell means the platform default: PowerShell on Windows.
  if (!shellPath) return IS_WINDOWS ? "powershell" : "posix";
  const exe = shellPath
    .replace(/\\/g, "/")
    .split("/")
    .pop()!
    .toLowerCase()
    .replace(/\.exe$/, "");
  if (exe === "powershell" || exe === "pwsh") return "powershell";
  if (exe === "cmd") return "cmd";
  return "posix";
}

function envLine(name: string, value: string, dialect: ShellDialect): string {
  switch (dialect) {
    case "powershell":
      return `$env:${name} = '${value.replace(/'/g, "''")}'`;
    // cmd has no reliable quoting for `set`; the value runs to end of line,
    // which is why project-supplied env is gated behind workspace trust.
    case "cmd":
      return `set ${name}=${value}`;
    default:
      return `export ${name}='${value.replace(/'/g, `'\\''`)}'`;
  }
}

function sameDir(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  return norm(a) === norm(b);
}

/**
 * The shell's own clear-screen. Clearing only the terminal view is not enough
 * on Windows: ConPTY keeps its own screen and paints the old output back.
 */
export function clearScreenLine(dialect: ShellDialect): string {
  return dialect === "powershell" ? "Clear-Host" : dialect === "cmd" ? "cls" : "clear";
}

/** Split `a && b` at top-level `&&`, leaving quoted text alone. */
export function splitChain(command: string): string[] {
  const parts: string[] = [];
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "&" && command[i + 1] === "&") {
      parts.push(command.slice(start, i).trim());
      start = i + 2;
      i++;
    }
  }
  parts.push(command.slice(start).trim());
  return parts.filter((p) => p.length > 0);
}

/**
 * PowerShell reads a line that opens with a quoted string as a string, not a
 * program, so a quoted interpreter path needs the call operator.
 */
function invocable(step: string, dialect: ShellDialect): string {
  return dialect === "powershell" && /^["']/.test(step) ? `& ${step}` : step;
}

/**
 * The run command as this shell needs it. `&&` chains (compile, then run)
 * become `; if ($?) { … }` for PowerShell, since Windows PowerShell 5.1 has
 * no `&&`; the rewrite reads the same in PowerShell 7.
 */
export function commandForShell(command: string, dialect: ShellDialect): string {
  const steps = splitChain(command).map((s) => invocable(s, dialect));
  if (dialect !== "powershell" || steps.length < 2) return steps.join(" && ");
  return steps.reduceRight((rest, step) => `${step}; if ($?) { ${rest} }`);
}

/**
 * The run as one line for a one-shot shell (no terminal): environment, then
 * the command. The one-shot runner already starts in the run's directory.
 */
export function oneShotCommand(spec: Pick<RunSpec, "command" | "env">, dialect: ShellDialect): string {
  const env = Object.keys(spec.env)
    .sort()
    .map((name) => envLine(name, spec.env[name], dialect));
  const sep = dialect === "cmd" ? " & " : "; ";
  return [...env, commandForShell(spec.command, dialect)].join(sep);
}

/**
 * The lines to submit, in order: cd, then environment, then the command. Each
 * is its own submission rather than a `&&` chain, because that separator
 * differs across bash, PowerShell 5 and cmd.
 */
export function planRunSubmission(
  spec: RunSpec,
  currentCwd: string | null,
  dialect: ShellDialect = "posix",
): string[] {
  const lines: string[] = [];
  if (currentCwd === null || !sameDir(currentCwd, spec.cwd)) {
    lines.push(`cd ${quoteShellPath(spec.cwd)}`);
  }
  // Sorted so a re-run produces byte-identical output and diffs stay readable.
  for (const name of Object.keys(spec.env).sort()) {
    lines.push(envLine(name, spec.env[name], dialect));
  }
  lines.push(commandForShell(spec.command, dialect));
  return lines;
}
