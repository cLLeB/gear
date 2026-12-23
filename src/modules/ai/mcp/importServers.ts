// Finds the MCP servers other AI apps on this computer already have, so they
// can be used in Gear without typing them again.

import { homeDir } from "@tauri-apps/api/path";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { parseJson5 } from "@/lib/lang/json5";
import { quickPick } from "@/modules/quick-pick";
import { native } from "../lib/native";
import { restartMcp } from "./manager";

export type RawServer = Record<string, unknown>;
export interface Found {
  app: string;
  name: string;
  server: RawServer;
}

const slash = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
const isTable = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** One TOML value as Codex writes them: strings, arrays of strings, inline tables, numbers, booleans. */
function tomlValue(raw: string): unknown {
  const s = raw.trim();
  if (/^'''|^"""/.test(s)) return s.slice(3).replace(/('''|""")\s*$/, "");
  if (s.startsWith("'")) return s.slice(1, s.indexOf("'", 1));
  if (s.startsWith("[")) return splitTop(s.slice(1, s.lastIndexOf("]"))).map(tomlValue);
  if (s.startsWith("{"))
    return Object.fromEntries(
      splitTop(s.slice(1, s.lastIndexOf("}"))).map((kv) => {
        const at = kv.indexOf("=");
        return [kv.slice(0, at).trim().replace(/^["']|["']$/g, ""), tomlValue(kv.slice(at + 1))];
      }),
    );
  const quoted = /^"(?:[^"\\]|\\.)*"/.exec(s);
  if (quoted)
    try {
      return JSON.parse(quoted[0]);
    } catch {
      return quoted[0].slice(1, -1);
    }
  const bare = s;
  return bare === "true" ? true : bare === "false" ? false : Number.isFinite(Number(bare)) && bare ? Number(bare) : bare;
}

/** Splits at commas that aren't inside quotes, brackets or braces. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") depth--;
    else if (c === "," && !depth) {
      out.push(s.slice(from, i));
      from = i + 1;
    }
  }
  out.push(s.slice(from));
  return out.map((x) => x.trim()).filter(Boolean);
}

/** A line without its comment; "#" inside quotes stays. */
const plain = (line: string) => (/^((?:"(?:[^"\\]|\\.)*"|'[^']*'|[^"'#])*)#/.exec(line)?.[1] ?? line).trim();

const open = (s: string) => {
  const bare = s.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, "");
  return (bare.match(/[[{]/g)?.length ?? 0) > (bare.match(/[\]}]/g)?.length ?? 0);
};

/** The [mcp_servers.*] tables of Codex's config.toml. */
export function codexServers(text: string): Record<string, RawServer> {
  const out: Record<string, RawServer> = {};
  let target: Record<string, unknown> | null = null;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = plain(lines[i]);
    if (!line) continue;
    const head = /^\[\s*(.+?)\s*\]$/.exec(line);
    if (head && !line.includes("=")) {
      const path = (head[1].match(/"[^"]*"|'[^']*'|[^.]+/g) ?? []).map((k) => k.trim().replace(/^["']|["']$/g, ""));
      target = null;
      if (path[0] !== "mcp_servers" || !path[1]) continue;
      target = out[path[1]] ??= {};
      for (const k of path.slice(2)) target = (target[k] ??= {}) as Record<string, unknown>;
      continue;
    }
    const at = line.indexOf("=");
    if (!target || at < 0) continue;
    let value = line.slice(at + 1);
    while (open(value) && i + 1 < lines.length) value += `\n${plain(lines[++i])}`;
    target[line.slice(0, at).trim().replace(/^["']|["']$/g, "")] = tomlValue(value);
  }
  return out;
}

/** An entry in Gear's own format, or null when it can't run outside that app. */
export function toGear(server: RawServer): RawServer | null {
  const s = { ...server };
  // Gemini CLI, Codex and Zed name some things differently.
  if (typeof s.httpUrl === "string") s.url = s.httpUrl;
  if (isTable(s.http_headers)) s.headers = s.http_headers;
  if (typeof s.bearer_token_env_var === "string") s.headers = { ...(isTable(s.headers) ? s.headers : {}), Authorization: `Bearer \${${s.bearer_token_env_var}}` };
  if (isTable(s.command)) {
    const c = s.command;
    s.command = c.path;
    s.args = c.args;
    s.env = c.env;
  }
  // VS Code writes ${env:NAME}; the others ${NAME}.
  const text = JSON.stringify(s).replace(/\$\{env:([A-Za-z_]\w*)\}/g, "${$1}");
  // It asks for these when the server starts, which Gear can't do.
  if (/\$\{(input|command):/.test(text)) return null;
  const v = JSON.parse(text) as RawServer;
  if (typeof v.url === "string" && v.type !== "stdio") return { type: "http", url: v.url, ...(isTable(v.headers) && Object.keys(v.headers).length ? { headers: v.headers } : {}), ...(isTable(v.oauth) ? { oauth: v.oauth } : {}) };
  if (typeof v.command !== "string" || !v.command) return null;
  return { command: v.command, ...(Array.isArray(v.args) && v.args.length ? { args: v.args } : {}), ...(isTable(v.env) && Object.keys(v.env).length ? { env: v.env } : {}), ...(typeof v.cwd === "string" ? { cwd: v.cwd } : {}) };
}

/** The servers in one config file, whatever app wrote it. */
export function serversIn(text: string, file: string, root: string | null): Record<string, RawServer> {
  if (file.endsWith(".toml")) return codexServers(text);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    try {
      raw = parseJson5(text);
    } catch {
      return {};
    }
  }
  if (!isTable(raw)) return {};
  const out: Record<string, RawServer> = {};
  const add = (t: unknown) => {
    if (isTable(t)) for (const [k, v] of Object.entries(t)) if (isTable(v)) out[k] = v;
  };
  add(raw.mcpServers);
  add(raw.servers);
  add(raw.context_servers);
  // Claude Code keeps servers per project too.
  if (root && isTable(raw.projects)) for (const [dir, p] of Object.entries(raw.projects)) if (slash(dir).toLowerCase() === slash(root).toLowerCase() && isTable(p)) add(p.mcpServers);
  return out;
}

async function places(root: string | null): Promise<[string, string][]> {
  const home = slash(await homeDir());
  const data = [`${home}/AppData/Roaming`, `${home}/Library/Application Support`, `${home}/.config`];
  return [
    ["Claude Code", `${home}/.claude.json`],
    ...data.map((d): [string, string] => ["Claude Desktop", `${d}/Claude/claude_desktop_config.json`]),
    ["Cursor", `${home}/.cursor/mcp.json`],
    ...data.map((d): [string, string] => ["VS Code", `${d}/Code/User/mcp.json`]),
    ["Windsurf", `${home}/.codeium/windsurf/mcp_config.json`],
    ["Codex", `${home}/.codex/config.toml`],
    ["Gemini CLI", `${home}/.gemini/settings.json`],
    ...[`${home}/AppData/Roaming/Zed/settings.json`, `${home}/.config/zed/settings.json`].map((p): [string, string] => ["Zed", p]),
    ...(root ? ([["Cursor (this project)", `${slash(root)}/.cursor/mcp.json`], ["VS Code (this project)", `${slash(root)}/.vscode/mcp.json`]] as [string, string][]) : []),
  ];
}

export async function findServers(root: string | null): Promise<Found[]> {
  const lists = await Promise.all(
    (await places(root)).map(async ([name, path]) => {
      const r = await native.readFile(path).catch(() => null);
      return r?.kind === "text" ? Object.entries(serversIn(r.content, path, root)).map(([n, server]) => ({ app: name, name: n, server })) : [];
    }),
  );
  return lists.flat();
}

const where = (s: RawServer) => (typeof s.url === "string" ? s.url : [s.command, ...(Array.isArray(s.args) ? s.args : [])].join(" ")).slice(0, 90);

export async function importMcpServers(): Promise<void> {
  const root = app().workspaceRoot();
  const path = `${slash(await homeDir())}/.gear/mcp.json`;
  const text = await native.readFile(path).then((r) => (r.kind === "text" ? r.content : null)).catch(() => null);
  let config: { mcpServers?: Record<string, unknown> } = {};
  if (text?.trim())
    try {
      config = JSON.parse(text);
    } catch {
      toast.error("~/.gear/mcp.json isn't valid JSON", { description: "Fix it first, so nothing in it is lost.", action: { label: "Open", onClick: () => app().openFile(path) } });
      return;
    }
  const have = new Set(Object.keys(config.mcpServers ?? {}));
  const seen = new Set<string>();
  const usable: Found[] = [];
  let left = 0;
  for (const f of await findServers(root)) {
    const server = toGear(f.server);
    if (!server) left++;
    else if (!have.has(f.name) && !seen.has(f.name)) {
      seen.add(f.name);
      usable.push({ ...f, server });
    }
  }
  const note = left ? ` ${left} can't be imported: they need something only that app can fill in.` : "";
  if (!usable.length) {
    toast.info("No other MCP servers found", { description: `Looked in Claude, Cursor, VS Code, Windsurf, Codex, Gemini CLI and Zed.${note}` });
    return;
  }
  const pick = await quickPick<Found[]>(
    [...(usable.length > 1 ? [{ label: `All ${usable.length}`, description: "add every server below", value: usable }] : []), ...usable.map((f) => ({ label: f.name, description: f.app, detail: where(f.server), value: [f] }))],
    { title: "Use these MCP servers in Gear", placeholder: "Copied to ~/.gear/mcp.json; local ones run their command on this computer" },
  );
  if (!pick) return;
  config.mcpServers = { ...config.mcpServers, ...Object.fromEntries(pick.map((f) => [f.name, f.server])) };
  await native.createDir(path.replace(/\/[^/]+$/, "")).catch(() => {});
  await native.writeFile(path, `${JSON.stringify(config, null, 2)}\n`, "user");
  await restartMcp(root);
  toast.success(`Added ${pick.map((f) => f.name).join(", ")}`, { description: note.trim() || undefined });
}
