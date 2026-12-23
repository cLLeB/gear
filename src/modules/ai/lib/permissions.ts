// What Gear's own agent may do without asking: a mode for the whole chat, and
// rules the user adds with "Always allow" on an approval card.

import { create } from "zustand";
import { IS_WINDOWS } from "@/lib/platform";
import { extraDirsOf } from "./extraDirs";
import { originOf } from "./isolated";
import { currentView, hostOf, isLocalHost } from "@/modules/preview/lib/agentBrowser";
import { usePlanStore } from "../store/planStore";

/** plan is kept by the plan store; it is listed with the others in the UI. */
export type PermissionMode = "ask" | "edits" | "auto";

/** A tool the user always allows in one workspace; commands by their first words. */
export interface PermissionRule {
  tool: string;
  /** For commands: the words it must start with, e.g. "npm test". For the browser: the site. */
  prefix?: string;
  /** Workspace root the rule belongs to. */
  root: string;
}

const MODE_KEY = "gear.ai.permissionMode";
const RULES_KEY = "gear.ai.permissionRules";
const NEVER_KEY = "gear.ai.neverRules";
const SANDBOX_KEY = "gear.ai.sandbox";
const EDIT_TOOLS = new Set(["edit", "multi_edit", "write_file", "create_directory", "rename_symbol", "move_path", "copy_path", "edit_notebook"]);
const COMMAND_TOOLS = new Set(["bash_run", "bash_background", "terminal_open", "terminal_send"]);
/** What does harm when typed into a program that is already running: a REPL, a database, a debugger. */
const RISKY_INPUT = /\b(remove|unlink|rmtree|rmdir|rmSync|drop|delete|truncate|update|grant|system|exec\w*|spawn\w*|popen|subprocess|shell)\b/i;
const commandOf = (input: Record<string, unknown>) => String(input.command ?? input.text ?? "");
/** The browser tools share one rule per site. */
const BROWSER = "browser";
const isBrowserTool = (tool: string) => tool.startsWith("browser_");

/** The site a browser call is about: the address it opens, else the page in front. */
export function browserHost(input: Record<string, unknown>): string | null {
  return hostOf(String(input.url || currentView()?.url || ""));
}

function read<T>(key: string, fallback: T, ok: (v: unknown) => boolean): T {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return ok(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
const write = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* applies to this session only */
  }
};

/** Something the AI may not do in a project, whatever the mode; written as in denyRules.ts. */
export interface NeverRule {
  rule: string;
  root: string;
}

interface PermissionState {
  /** Commands can only change files in the project: see sandbox.ts. */
  sandbox: boolean;
  sandboxNetwork: boolean;
  setSandbox: (p: { on?: boolean; network?: boolean }) => void;
  never: NeverRule[];
  addNever: (r: NeverRule) => void;
  removeNever: (r: NeverRule) => void;
  mode: PermissionMode;
  rules: PermissionRule[];
  setMode: (m: PermissionMode) => void;
  addRule: (r: PermissionRule) => void;
  removeRule: (r: PermissionRule) => void;
}

const same = (a: PermissionRule, b: PermissionRule) => a.tool === b.tool && a.prefix === b.prefix && normalize(a.root) === normalize(b.root);

const sameNever = (a: NeverRule, b: NeverRule) => a.rule === b.rule && normalize(a.root) === normalize(b.root);

export const usePermissions = create<PermissionState>((set, get) => ({
  mode: read<PermissionMode>(MODE_KEY, "ask", (v) => v === "ask" || v === "edits" || v === "auto"),
  rules: read<PermissionRule[]>(RULES_KEY, [], Array.isArray),
  sandbox: read<{ on?: boolean }>(SANDBOX_KEY, {}, (v) => !!v && typeof v === "object").on === true,
  sandboxNetwork: read<{ network?: boolean }>(SANDBOX_KEY, {}, (v) => !!v && typeof v === "object").network === true,
  setSandbox: (p) => {
    const next = { on: p.on ?? get().sandbox, network: p.network ?? get().sandboxNetwork };
    write(SANDBOX_KEY, next);
    set({ sandbox: next.on, sandboxNetwork: next.network });
  },
  never: read<NeverRule[]>(NEVER_KEY, [], Array.isArray),
  addNever: (r) => {
    if (get().never.some((x) => sameNever(x, r))) return;
    const never = [...get().never, r];
    write(NEVER_KEY, never);
    set({ never });
  },
  removeNever: (r) => {
    const never = get().never.filter((x) => !sameNever(x, r));
    write(NEVER_KEY, never);
    set({ never });
  },
  setMode: (mode) => {
    write(MODE_KEY, mode);
    set({ mode });
  },
  addRule: (r) => {
    if (get().rules.some((x) => same(x, r))) return;
    const rules = [...get().rules, r];
    write(RULES_KEY, rules);
    set({ rules });
  },
  removeRule: (r) => {
    const rules = get().rules.filter((x) => !same(x, r));
    write(RULES_KEY, rules);
    set({ rules });
  },
}));

/** Forward slashes, "." and ".." resolved, no trailing slash; Windows paths lower-cased. */
export function normalize(path: string): string {
  const p = path.replace(/\\/g, "/");
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (part === "." || (part === "" && out.length)) continue;
    if (part === ".." && out.length && out[out.length - 1] !== "") out.pop();
    else out.push(part);
  }
  const s = out.join("/");
  return /^[a-zA-Z]:/.test(s) ? s.toLowerCase() : s;
}

export function isInside(path: string, root: string | null): boolean {
  if (!root) return false;
  const p = normalize(path);
  const r = normalize(root);
  return p === r || p.startsWith(`${r}/`);
}

/** In the project, or in a folder the user added to it. */
export const inWork = (path: string, root: string | null): boolean => isInside(path, root) || extraDirsOf(root).some((d) => isInside(path, d));

/** Anything that chains, substitutes or redirects: the first words no longer say what runs. */
const COMPOUND = /[;&|<>`\n\r]|\$\(|\$\{|%\w+%/;

/** Commands that destroy work, publish, or reach beyond the project: always asked, even in auto mode. */
const RISKY = [
  /\b(rm|rmdir|del|erase|rd|remove-item|ri|shred|unlink|truncate|format|clear-content)\b/i,
  /\b(sudo|su|doas|runas|chmod|chown|icacls|takeown|kill|pkill|killall|taskkill|stop-process|shutdown|reboot|restart-computer|reg|regedit|setx|schtasks|crontab|systemctl|launchctl)\b/i,
  /\bgit\b.*\b(push|reset|clean|rebase|filter-branch|restore|checkout|switch|stash|branch\s+-[dD]|tag\s+-d|remote|config|gc|update-ref)\b/i,
  /\b(npm|pnpm|yarn|bun|cargo|gem|twine|poetry|uv)\b.*\b(publish|unpublish|login|logout|yank|owner|token)\b/i,
  /\b(gh|glab|az|aws|gcloud|kubectl|helm|terraform|pulumi|docker|podman|vercel|netlify|flyctl|fly|heroku|wrangler|firebase|supabase)\b/i,
  /\b(ssh|scp|sftp|rsync|nc|ncat|telnet|ftp|curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm|start-bitstransfer)\b/i,
  /\b(psql|mysql|mongosh?|redis-cli|sqlcmd|sqlite3)\b/i,
  // Inline code, bulk deletion, and writing outside the project.
  /\b(node|deno|bun|python3?|py|perl|ruby|php|bash|sh|zsh|pwsh|powershell|cmd)\b.*\s(-e|-c|-r|-command|-encodedcommand|-enc|\/c|\/k|eval)(\s|$)/i,
  /\bfind\b.*\s-(delete|exec|execdir|ok)\b|\bxargs\b/i,
  />{1,2}\s*["']?(\/(?!dev\/null)|~|\\|[a-z]:|\.\.|\$)/i,
  /\b(eval|iex|invoke-expression|base64|start-process)\b/i,
  /\.env\b|\bid_rsa\b|\.ssh\b|\.aws\b|\.npmrc\b/i,
  /(^|\s)(-f|--force|--hard|--no-verify)(\s|=|$)/i,
];

export function isRisky(command: string): boolean {
  return /\$\(|`/.test(command) || RISKY.some((re) => re.test(command));
}

/** The words an "Always allow" rule keeps: the program and its subcommand, never its arguments. */
export function rulePrefix(command: string): string | null {
  const c = command.trim();
  if (!c || COMPOUND.test(c) || isRisky(c)) return null;
  const words = c.split(/\s+/);
  const runner = /^(npm|pnpm|yarn|bun|npx|pnpx|bunx|cargo|go|git|make|just|task|python3?|py|node|deno|dotnet|mvn|gradle|gradlew|uv|poetry|rake|bundle|composer|php|mix|flutter|dart|swift|zig)$/i;
  if (!runner.test(words[0].replace(/^\.\//, ""))) return words[0];
  // "npm run build", not every "npm run"; and a bare interpreter would allow any script.
  const n = /^(run|exec|dlx|x)$/i.test(words[1] ?? "") ? 3 : 2;
  return words.length >= n ? words.slice(0, n).join(" ") : null;
}

function ruleMatches(r: PermissionRule, tool: string, input: Record<string, unknown>, root: string | null): boolean {
  if (r.tool !== tool || !root || normalize(r.root) !== normalize(root)) return false;
  if (!COMMAND_TOOLS.has(tool)) return true;
  const c = String(input.command ?? "").trim();
  return !!r.prefix && !COMPOUND.test(c) && !isRisky(c) && (c === r.prefix || c.startsWith(`${r.prefix} `));
}

export interface PermissionContext {
  root: string | null;
  /** Absolute path for the tool's `path` input, or null when it can't be resolved. */
  resolve: (path: string) => string | null;
  /** False for agents working on their own, which plan mode doesn't concern. */
  planning?: boolean;
}

/** Whether this call has to be approved by the user. */
export function needsApproval(tool: string, input: Record<string, unknown>, ctx: PermissionContext): boolean {
  const { mode, rules } = usePermissions.getState();
  const home = originOf(ctx.root);
  if (isBrowserTool(tool)) {
    const host = browserHost(input);
    // Without a site the call can only fail. This computer's pages are the user's own work.
    if (!host || isLocalHost(host)) return false;
    return !rules.some((r) => r.tool === BROWSER && r.prefix === host && !!home && normalize(r.root) === normalize(home));
  }
  const isEdit = EDIT_TOOLS.has(tool);
  // Plan mode only queues edits; they are reviewed together at the end.
  const planning = ctx.planning ?? usePlanStore.getState().active;
  if (planning) return !isEdit;
  if (isEdit) {
    // Outside the project is asked in every mode.
    const paths = input.path === undefined && input.to !== undefined ? [input.from, input.to] : [input.path];
    if (!paths.every((p) => inWork(ctx.resolve(String(p ?? "")) ?? "", ctx.root))) return true;
    return mode === "ask";
  }
  const { sandbox, sandboxNetwork } = usePermissions.getState();
  const confinable = tool === "bash_run" || tool === "bash_background";
  // Terminals aren't confined, so what goes into them is asked too.
  if (sandbox && ((confinable && input.outside_sandbox === true) || tool === "terminal_open" || tool === "terminal_send")) return true;
  if (rules.some((r) => ruleMatches(r, tool, input, home))) return false;
  // Confined to the project and without a network it can do no more than an edit can.
  if (sandbox && confinable && !sandboxNetwork && !IS_WINDOWS && mode !== "ask") return isRisky(commandOf(input));
  if (COMMAND_TOOLS.has(tool)) return mode !== "auto" || isRisky(commandOf(input)) || (tool === "terminal_send" && RISKY_INPUT.test(commandOf(input)));
  return true;
}

/** The rule "Always allow" would add for a call, or null when it shouldn't be offered. */
export function ruleFor(tool: string, input: Record<string, unknown>, root: string | null): PermissionRule | null {
  if (!root || EDIT_TOOLS.has(tool)) return null;
  if (isBrowserTool(tool)) {
    const host = browserHost(input);
    return host ? { tool: BROWSER, prefix: host, root } : null;
  }
  // What is typed into a running program can't be judged by its first words.
  if (tool === "terminal_send") return null;
  if (COMMAND_TOOLS.has(tool)) {
    // Leaving the sandbox is asked each time.
    const prefix = input.outside_sandbox === true ? null : rulePrefix(String(input.command ?? ""));
    return prefix ? { tool, prefix, root } : null;
  }
  return tool.startsWith("mcp__") ? { tool, root } : null;
}

export const isEditTool = (tool: string) => EDIT_TOOLS.has(tool);

export const MODES: { id: PermissionMode | "plan"; name: string; detail: string }[] = [
  { id: "ask", name: "Ask first", detail: "Asks before every edit and command" },
  { id: "edits", name: "Accept edits", detail: "Edits project files freely, asks before commands" },
  { id: "auto", name: "Auto", detail: "Also runs commands; still asks before risky ones" },
  { id: "plan", name: "Plan", detail: "Writes a plan for you to change and approve first" },
];

/** The mode shown in the picker, with plan mode folded in. */
export function setActiveMode(id: PermissionMode | "plan"): void {
  const plan = usePlanStore.getState();
  if (id === "plan") return plan.enable();
  if (plan.active) plan.disable();
  usePermissions.getState().setMode(id);
}
