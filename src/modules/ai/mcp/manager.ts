// Connects the MCP servers a workspace configures and exposes their tools to
// Gear's agent. Connections are reused across turns and rebuilt when a config
// file changes; a server that fails is reported, never fatal to the chat.

import { homeDir } from "@tauri-apps/api/path";
import { invoke } from "@tauri-apps/api/core";
import { jsonSchema, tool, type Tool } from "ai";
import { create } from "zustand";
import { native } from "../lib/native";
import { needsApproval } from "../lib/permissions";
import { toast } from "sonner";
import { accessToken, type Challenge, signIn } from "./auth";
import { McpConnection, McpSignIn, resultToModel, type McpTool } from "./client";
import { mergeServers, parseMcpConfig, toolName, type McpServerConfig } from "./config";

export interface McpServerStatus {
  name: string;
  source: string;
  state: "connecting" | "ready" | "failed" | "disabled" | "signin";
  tools: number;
  error?: string;
}

interface McpState {
  servers: McpServerStatus[];
  configFiles: string[];
}

export const useMcpStore = create<McpState>(() => ({ servers: [], configFiles: [] }));

const slash = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

async function readText(path: string): Promise<string | null> {
  try {
    const r = await native.readFile(path);
    return r.kind === "text" ? r.content : null;
  } catch {
    return null;
  }
}

/** Config files in order of increasing precedence. */
export async function configPaths(root: string | null): Promise<string[]> {
  const home = slash(await homeDir().catch(() => ""));
  const out = home ? [`${home}/.gear/mcp.json`] : [];
  if (root) out.push(`${slash(root)}/.gear/mcp.json`, `${slash(root)}/.mcp.json`);
  return out;
}

async function loadConfigs(root: string | null): Promise<{ servers: (McpServerConfig & { source: string })[]; files: string[]; key: string }> {
  const files: string[] = [];
  const lists: (McpServerConfig & { source: string })[][] = [];
  let key = "";
  for (const path of await configPaths(root)) {
    const text = await readText(path);
    if (text == null) continue;
    files.push(path);
    key += `${path}\u0000${text}\u0000`;
    const names = [...text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
    const env = names.length ? await invoke<Record<string, string>>("acp_env_vars", { names }).catch(() => ({})) : {};
    const { servers } = parseMcpConfig(text, env);
    lists.push(servers.map((s) => ({ ...s, source: path })));
  }
  return { servers: mergeServers(...lists) as (McpServerConfig & { source: string })[], files, key };
}

interface Live {
  key: string;
  conns: Map<string, { conn: McpConnection; tools: McpTool[] }>;
}

let live: Live | null = null;
let connecting: Promise<Live> | null = null;

function setStatus(name: string, patch: Partial<McpServerStatus> & { source?: string }) {
  useMcpStore.setState((s) => {
    const others = s.servers.filter((x) => x.name !== name);
    const prev = s.servers.find((x) => x.name === name);
    const next = { name, source: "", state: "connecting", tools: 0, ...prev, ...patch } as McpServerStatus;
    return { servers: [...others, next].sort((a, b) => a.name.localeCompare(b.name)) };
  });
}

async function connectAll(root: string | null): Promise<Live> {
  const { servers, files, key } = await loadConfigs(root);
  if (live && live.key === key) return live;
  if (live) for (const { conn } of live.conns.values()) void conn.close();
  useMcpStore.setState({ servers: [], configFiles: files });
  const conns = new Map<string, { conn: McpConnection; tools: McpTool[] }>();
  await Promise.all(
    servers.map(async (cfg) => {
      if (cfg.disabled) {
        setStatus(cfg.name, { source: cfg.source, state: "disabled" });
        return;
      }
      setStatus(cfg.name, { source: cfg.source, state: "connecting" });
      try {
        const conn = await McpConnection.connect(cfg, root);
        const tools = await conn.listTools();
        conns.set(cfg.name, { conn, tools });
        setStatus(cfg.name, { state: "ready", tools: tools.length, error: undefined });
      } catch (e) {
        if (e instanceof McpSignIn) needsSignIn(cfg, e.challenge, root);
        else setStatus(cfg.name, { state: "failed", error: e instanceof Error ? e.message : String(e) });
      }
    }),
  );
  live = { key, conns };
  return live;
}

/** Servers waiting for a sign-in, with what they asked for. */
const wanting = new Map<string, { cfg: McpServerConfig; challenge: Challenge; root: string | null }>();
const told = new Set<string>();

function needsSignIn(cfg: McpServerConfig, challenge: Challenge, root: string | null): void {
  wanting.set(cfg.name, { cfg, challenge, root });
  setStatus(cfg.name, { state: "signin", error: undefined });
  // Once per server and run of Gear, not with every message.
  if (told.has(cfg.name)) return;
  told.add(cfg.name);
  toast.info(`${cfg.name} needs you to sign in`, { description: "Its tools can be used after that.", duration: 15_000, action: { label: "Sign in", onClick: () => void signInTo(cfg.name) } });
}

/** Sends the user to the server's sign-in page and connects it once they are back. */
export async function signInTo(name: string): Promise<void> {
  const w = wanting.get(name);
  if (w?.cfg.type !== "http") return;
  const t = toast.loading(`Sign in to ${name} in your browser…`);
  try {
    await signIn(w.cfg, w.challenge);
    wanting.delete(name);
    await restartMcp(w.root);
    const s = useMcpStore.getState().servers.find((x) => x.name === name);
    if (s?.state === "ready") toast.success(`Signed in to ${name}`, { id: t, description: `${s.tools} tool${s.tools === 1 ? "" : "s"} ready` });
    else toast.error(`${name} still doesn't connect`, { id: t, description: s?.error ?? "It asked for a sign-in again." });
  } catch (e) {
    toast.error(`Couldn't sign in to ${name}`, { id: t, description: e instanceof Error ? e.message : String(e) });
  }
}

/** Connected servers for this workspace (connecting on first use or after a config change). */
export function ensureMcp(root: string | null): Promise<Live> {
  connecting ??= connectAll(root).finally(() => {
    connecting = null;
  });
  return connecting;
}

/** A connected remote server's address. */
export function serverUrl(name: string): string | null {
  const c = live?.conns.get(name)?.conn.config;
  return c?.type === "http" ? c.url : null;
}

/** Drops every connection; the next turn reconnects from the config files. */
export async function restartMcp(root: string | null): Promise<void> {
  if (live) for (const { conn } of live.conns.values()) await conn.close();
  live = null;
  await ensureMcp(root);
}

/** The MCP servers' tools as agent tools, named `mcp__server__tool`. */
export async function mcpTools(root: string | null): Promise<Record<string, Tool>> {
  const { conns } = await ensureMcp(root);
  const out: Record<string, Tool> = {};
  for (const [server, { conn, tools }] of conns) {
    for (const t of tools) {
      const name = toolName(server, t.name);
      if (out[name]) continue;
      const readOnly = t.annotations?.readOnlyHint === true;
      out[name] = tool({
        description: `[MCP: ${server}] ${t.description ?? t.title ?? t.name}`.slice(0, 1024),
        inputSchema: jsonSchema(normalizeSchema(t.inputSchema)),
        needsApproval: (input) => !readOnly && needsApproval(name, (input ?? {}) as Record<string, unknown>, { root, resolve: () => null }),
        execute: async (args) => {
          try {
            return resultToModel(await conn.callTool(t.name, args));
          } catch (e) {
            if (e instanceof McpSignIn) {
              told.delete(server);
              needsSignIn(conn.config, e.challenge, root);
            }
            return { error: e instanceof Error ? e.message : String(e) };
          }
        },
      });
    }
  }
  return out;
}

/** Instructions the servers sent at initialize, for the system prompt. */
export function mcpInstructions(): string {
  if (!live) return "";
  return [...live.conns.entries()]
    .map(([name, { conn }]) => (conn.instructions.trim() ? `### ${name}\n${conn.instructions.trim()}` : ""))
    .filter(Boolean)
    .join("\n\n");
}

/** Providers reject tool schemas without a top-level object type. */
export function normalizeSchema(s: Record<string, unknown> | undefined): Record<string, unknown> {
  const schema = { ...(s ?? {}) };
  if (schema.type !== "object") schema.type = "object";
  if (!schema.properties || typeof schema.properties !== "object") schema.properties = {};
  delete schema.$schema;
  return schema;
}

/** The servers in ACP's shape, so Claude Code / Codex / Gemini sessions get them too. */
export async function acpMcpServers(root: string | null): Promise<unknown[]> {
  const { servers } = await loadConfigs(root);
  return Promise.all(
    servers
      .filter((s) => !s.disabled)
      .map(async (s) => {
        if (s.type === "stdio") return { name: s.name, command: s.command, args: s.args, env: Object.entries(s.env).map(([name, value]) => ({ name, value })) };
        const own = Object.keys(s.headers).some((h) => h.toLowerCase() === "authorization");
        const token = own ? null : await accessToken(s.url).catch(() => null);
        return { type: "http", name: s.name, url: s.url, headers: Object.entries({ ...(token ? { Authorization: `Bearer ${token}` } : {}), ...s.headers }).map(([name, value]) => ({ name, value })) };
      }),
  );
}
