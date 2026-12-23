// MCP server configuration, in the `.mcp.json` format other AI tools use:
//
//   { "mcpServers": {
//       "github": { "type": "http", "url": "https://api.githubcopilot.com/mcp/", "headers": { … } },
//       "files":  { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "."], "env": { … } }
//   } }
//
// Read from <workspace>/.mcp.json, <workspace>/.gear/mcp.json and
// ~/.gear/mcp.json (workspace entries win on name clashes).

export type McpServerConfig =
  | { name: string; type: "stdio"; command: string; args: string[]; env: Record<string, string>; cwd?: string; disabled?: boolean }
  | { name: string; type: "http"; url: string; headers: Record<string, string>; oauth?: McpOauth; disabled?: boolean };

/** For servers whose sign-in needs an app the user registered themselves. */
export interface McpOauth {
  clientId?: string;
  clientSecret?: string;
  callbackPort?: number;
  scopes?: string;
}

const strMap = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === "object")
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x === "string") out[k] = x;
  return out;
};

/** `${VAR}` and `${VAR:-default}` from the environment map given. */
export function expandVars(s: string, env: Record<string, string | undefined>): string {
  return s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_m, name: string, dflt?: string) => env[name] ?? dflt ?? "");
}

/** Parses one config file's text. Bad entries are skipped and reported, never thrown. */
export function parseMcpConfig(text: string, env: Record<string, string | undefined> = {}): { servers: McpServerConfig[]; problems: string[] } {
  const problems: string[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { servers: [], problems: [`not valid JSON: ${e instanceof Error ? e.message : String(e)}`] };
  }
  const table = (raw as { mcpServers?: unknown; servers?: unknown })?.mcpServers ?? (raw as { servers?: unknown })?.servers;
  if (!table || typeof table !== "object") return { servers: [], problems: ['no "mcpServers" object'] };
  const servers: McpServerConfig[] = [];
  for (const [name, v] of Object.entries(table as Record<string, unknown>)) {
    const e = (v ?? {}) as Record<string, unknown>;
    const disabled = e.disabled === true || e.enabled === false;
    const x = (s: string) => expandVars(s, env);
    const url = typeof e.url === "string" ? e.url : typeof e.serverUrl === "string" ? e.serverUrl : null;
    if (url && e.type !== "stdio") {
      const headers = Object.fromEntries(Object.entries(strMap(e.headers)).map(([k, h]) => [k, x(h)]));
      const o = (e.oauth && typeof e.oauth === "object" ? e.oauth : null) as Record<string, unknown> | null;
      const text = (v: unknown) => (typeof v === "string" && v ? x(v) : undefined);
      const oauth = o ? { clientId: text(o.clientId ?? o.client_id), clientSecret: text(o.clientSecret ?? o.client_secret), callbackPort: typeof o.callbackPort === "number" ? o.callbackPort : undefined, scopes: Array.isArray(o.scopes) ? o.scopes.join(" ") : text(o.scopes) } : undefined;
      servers.push({ name, type: "http", url: x(url), headers, ...(oauth ? { oauth } : {}), disabled });
    } else if (typeof e.command === "string" && e.command.trim()) {
      const args = Array.isArray(e.args) ? e.args.filter((a): a is string => typeof a === "string").map(x) : [];
      const envMap = Object.fromEntries(Object.entries(strMap(e.env)).map(([k, h]) => [k, x(h)]));
      servers.push({ name, type: "stdio", command: x(e.command), args, env: envMap, cwd: typeof e.cwd === "string" ? x(e.cwd) : undefined, disabled });
    } else problems.push(`${name}: needs "command" (local server) or "url" (remote server)`);
  }
  return { servers, problems };
}

/** Later lists override earlier ones by server name. */
export function mergeServers(...lists: McpServerConfig[][]): McpServerConfig[] {
  const byName = new Map<string, McpServerConfig>();
  for (const list of lists) for (const s of list) byName.set(s.name, s);
  return [...byName.values()];
}

/** A tool name the model APIs accept: `mcp__server__tool`, [A-Za-z0-9_-], at most 64 chars. */
export function toolName(server: string, tool: string): string {
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, "_");
  return `mcp__${clean(server)}__${clean(tool)}`.slice(0, 64);
}
