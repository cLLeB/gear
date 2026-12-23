// "Never allow" rules, in the format Claude Code uses - Bash(git push:*),
// Read(./.env), Edit(src/gen/**), WebFetch(domain:x.com), mcp__server__tool -
// so the deny and ask lists in .claude/settings.json hold for Gear's agent too.

import { browserHost, isEditTool, normalize } from "./permissions";

export interface PatternRule {
  text: string;
  /** Folder that relative paths in the rule start from. */
  base: string;
}

export interface RuleContext {
  resolve: (path: string) => string | null;
  home: string;
}

const COMMANDS = new Set(["bash_run", "bash_background", "terminal_open", "terminal_send"]);
const READS = new Set(["read_file", "read_notebook", "list_directory", "grep", "glob", "diagnostics", "code_lookup", "search_code"]);
const EDIT_WORDS = new Set(["edit", "write", "multiedit", "notebookedit"]);

/** What Claude Code calls a tool, for hooks and rules written for it. */
export function claudeName(tool: string): string {
  if (COMMANDS.has(tool)) return "Bash";
  if (tool === "write_file" || tool === "create_directory") return "Write";
  if (tool === "edit_notebook") return "NotebookEdit";
  if (isEditTool(tool) || tool === "delete_path") return "Edit";
  const names: Record<string, string> = { read_file: "Read", read_notebook: "Read", list_directory: "LS", grep: "Grep", glob: "Glob", web_fetch: "WebFetch", web_search: "WebSearch", run_subagent: "Task", todo_write: "TodoWrite", use_skill: "Skill", ask_user: "AskUserQuestion", present_plan: "ExitPlanMode" };
  return names[tool] ?? tool;
}

const escape = (s: string) => s.replace(/[.+^${}()|[\]\\]/g, "\\$&");

/** A gitignore-like pattern as a test on absolute, normalized paths. */
export function pathTest(pattern: string, base: string, home: string): RegExp {
  let p = pattern.trim().replace(/\\/g, "/");
  if (p.startsWith("//")) p = p.slice(1);
  else if (p.startsWith("~/")) p = `${home}/${p.slice(2)}`;
  else if (!/^[A-Za-z]:\//.test(p)) {
    const rel = p.replace(/^\.?\//, "");
    // Without a slash it means that name in any folder.
    p = `${base}/${rel.replace(/\/$/, "").includes("/") || p !== rel ? "" : "**/"}${rel}`;
  }
  const abs = normalize(p.replace(/\/$/, ""));
  const body = escape(abs)
    .replace(/\*\*\//g, "\u0001")
    .replace(/\*\*/g, "\u0002")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\u0001/g, "(?:.*/)?")
    .replace(/\u0002/g, ".*");
  // Whatever the disk makes of upper and lower case: .ENV is .env.
  return new RegExp(`^${body}(?:/.*)?$`, "i");
}

/** The commands inside a command line: a rule for one holds wherever it stands. */
export function commandsIn(line: string): string[] {
  return line
    .split(/&&|\|\||[;|&\n\r`{}()]|\$\(/)
    .map((c) => c.trim().replace(/^(?:(?:sudo|env|nohup|time|command|exec|&)\s+|[A-Za-z_]\w*=\S*\s+)+/, ""))
    .map((c) => c.replace(/^["']|["']$/g, "").replace(/\s+/g, " "))
    .filter(Boolean);
}

export function commandTest(pattern: string): RegExp {
  const p = pattern.trim().replace(/\s+/g, " ").replace(/:\*$/, " *");
  const open = / \*$/.test(p);
  const body = escape(open ? p.slice(0, -2) : p).replace(/\*/g, ".*");
  return new RegExp(`^${body}${open ? "(?: .*)?" : ""}$`, "is");
}

/** What in a command line may name a file. */
const wordsIn = (line: string) => line.split(/[\s"'`=<>|;&(),@]+/).filter((w) => w && !/^-+[\w-]*$/.test(w));

/** The paths a call is about. */
function pathsOf(tool: string, input: Record<string, unknown>, ctx: RuleContext): string[] {
  const raw = [input.path, input.from, input.to, input.root].filter((x): x is string => typeof x === "string" && !!x);
  if (!raw.length && READS.has(tool)) raw.push(".");
  return raw.flatMap((p) => ctx.resolve(p) ?? []).map(normalize);
}

export function ruleHits(rule: PatternRule, tool: string, input: Record<string, unknown>, ctx: RuleContext): boolean {
  const m = /^([A-Za-z_][\w*-]*)(?:\(([\s\S]*)\))?$/.exec(rule.text.trim());
  if (!m) return false;
  const [, name, arg] = m;
  const word = name.toLowerCase();
  if (word.startsWith("mcp__")) return tool.toLowerCase() === word || tool.toLowerCase().startsWith(`${word.replace(/(__)?\*$/, "")}__`);
  if (word === "bash" || word === "powershell") {
    if (!COMMANDS.has(tool)) return false;
    if (!arg || arg === "*") return true;
    const test = commandTest(arg);
    const line = String(input.command ?? input.text ?? "");
    return test.test(line.trim()) || commandsIn(line).some((c) => test.test(c));
  }
  if (EDIT_WORDS.has(word)) {
    if (!isEditTool(tool) && tool !== "delete_path") return false;
    if (!arg || arg === "*") return true;
    const test = pathTest(arg, rule.base, ctx.home);
    return pathsOf(tool, input, ctx).some((p) => test.test(p));
  }
  if (word === "read") {
    if (!READS.has(tool) && !(arg && (COMMANDS.has(tool) || tool === "copy_path" || tool === "move_path"))) return false;
    if (!arg || arg === "*") return true;
    const test = pathTest(arg, rule.base, ctx.home);
    // `cat .env` reads it as well.
    if (COMMANDS.has(tool)) return wordsIn(String(input.command ?? input.text ?? "")).some((w) => test.test(normalize(ctx.resolve(w) ?? w)));
    return pathsOf(tool, input, ctx).some((p) => test.test(p));
  }
  if (word === "webfetch") {
    const host = tool === "web_fetch" ? hostOf(String(input.url ?? "")) : tool.startsWith("browser_") ? browserHost(input) : null;
    if (!host) return false;
    const domain = arg?.replace(/^domain:/, "").toLowerCase();
    return !domain || domain === "*" || host === domain || host.endsWith(`.${domain.replace(/^\*\./, "")}`);
  }
  if (word === "agent" || word === "task") return tool === "run_subagent" && (!arg || String(input.type ?? "") === arg);
  if (word === "skill") return tool === "use_skill" && (!arg || String(input.name ?? "") === arg);
  return tool === name || claudeName(tool).toLowerCase() === word;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Files a Read rule hides: their lines are left out of search results. */
export function hiddenFile(rules: readonly PatternRule[], path: string, home: string): boolean {
  const p = normalize(path);
  return rules.some((r) => {
    const m = /^read\(([\s\S]+)\)$/i.exec(r.text.trim());
    return !!m && pathTest(m[1], r.base, home).test(p);
  });
}

/** The rule "Never allow" on an approval card adds, or null when there is none that makes sense. */
export function neverRule(tool: string, input: Record<string, unknown>, root: string | null): string | null {
  if (tool.startsWith("mcp__")) return tool;
  if (tool === "web_fetch") return hostOf(String(input.url ?? "")) ? `WebFetch(domain:${hostOf(String(input.url))})` : null;
  if (tool.startsWith("browser_")) return browserHost(input) ? `WebFetch(domain:${browserHost(input)})` : null;
  if (tool === "terminal_send") return null;
  if (COMMANDS.has(tool)) {
    const all = commandsIn(String(input.command ?? ""));
    const words = (all.length === 1 ? all[0] : "").split(" ").filter(Boolean);
    if (!words.length) return null;
    const two = /^(git|npm|pnpm|yarn|bun|npx|cargo|docker|gh|kubectl|terraform|go|python3?|node|make|dotnet|uv|pip)$/i.test(words[0]) && words[1] && !words[1].startsWith("-");
    return `Bash(${words.slice(0, two ? 2 : 1).join(" ")}:*)`;
  }
  const path = String(input.path ?? input.from ?? "").replace(/\\/g, "/");
  if ((isEditTool(tool) || tool === "delete_path") && path && root) {
    const r = root.replace(/\\/g, "/").replace(/\/+$/, "");
    return `Edit(${path.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? path.slice(r.length) : /^([a-zA-Z]:)?\//.test(path) ? `/${path}`.replace(/^\/([A-Za-z]:)/, "$1") : `/${path}`})`;
  }
  return null;
}
