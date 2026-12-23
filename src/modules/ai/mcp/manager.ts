// Connects the MCP servers a workspace configures and exposes their tools to
// Gear's agent. Connections are reused across turns and rebuilt when a config
// file changes; a server that fails is reported, never fatal to the chat.

import { homeDir } from "@tauri-apps/api/path";
import { invoke } from "@tauri-apps/api/core";
import { jsonSchema, tool, type Tool } from "ai";
import { z } from "zod";
import { create } from "zustand";
import { inputBox } from "@/modules/quick-pick";
import { native } from "../lib/native";
import type { ProviderId } from "../config";
import { needsApproval } from "../lib/permissions";
import { pictureOf, seesToolPictures } from "../lib/toolPictures";
import { toast } from "sonner";
import { accessToken, type Challenge, signIn } from "./auth";
import { McpConnection, McpSignIn, type McpPrompt, type McpResource, resultToModel, type McpTool } from "./client";
import { confirmPick } from "@/modules/quick-pick";
import { isTrusted, trust } from "../lib/projectTrust";
import { mergeServers, parseMcpConfig, toolName, type McpServerConfig } from "./config";

export interface McpServerStatus {
  name: string;
  source: string;
  state: "connecting" | "ready" | "failed" | "disabled" | "signin" | "unapproved";
  tools: number;
  error?: string;
}

export interface ServerPrompt extends McpPrompt {
  server: string;
  /** What is typed after "/". */
  command: string;
}
export type ServerResource = McpResource & { server: string };

interface McpState {
  servers: McpServerStatus[];
  prompts: ServerPrompt[];
  resources: ServerResource[];
  configFiles: string[];
}

export const useMcpStore = create<McpState>(() => ({ servers: [], prompts: [], resources: [], configFiles: [] }));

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

interface Connected {
  conn: McpConnection;
  tools: McpTool[];
  prompts: McpPrompt[];
  resources: McpResource[];
}

async function readOffers(conn: McpConnection): Promise<Connected> {
  conn.changed = false;
  const [tools, prompts, resources] = await Promise.all([conn.listTools(), conn.listPrompts(), conn.listResources()]);
  return { conn, tools, prompts, resources };
}

const typed = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Shows what the servers offer to the "/" and "@" menus. */
function publish(conns: Map<string, Connected>): void {
  useMcpStore.setState({
    prompts: [...conns].flatMap(([server, c]) => c.prompts.map((p) => ({ ...p, server, command: `${typed(server)}-${typed(p.name)}` }))),
    resources: [...conns].flatMap(([server, c]) => c.resources.map((r) => ({ ...r, server }))),
  });
}

interface Live {
  key: string;
  conns: Map<string, Connected>;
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
  if (live && live.key === key) {
    const now = live;
    const stale = [...now.conns].filter(([, c]) => c.conn.changed);
    for (const [name, c] of stale) {
      const next = await readOffers(c.conn).catch(() => null);
      if (!next) continue;
      now.conns.set(name, next);
      setStatus(name, { tools: next.tools.length });
    }
    if (stale.length) publish(now.conns);
    return now;
  }
  if (live) for (const { conn } of live.conns.values()) void conn.close();
  useMcpStore.setState({ servers: [], configFiles: files });
  const conns = new Map<string, Connected>();
  await Promise.all(
    servers.map(async (cfg) => {
      if (cfg.disabled) {
        setStatus(cfg.name, { source: cfg.source, state: "disabled" });
        return;
      }
      if (!approved(cfg, root)) {
        setStatus(cfg.name, { source: cfg.source, state: "unapproved" });
        return;
      }
      setStatus(cfg.name, { source: cfg.source, state: "connecting" });
      try {
        const conn = await McpConnection.connect(cfg, root);
        const c = await readOffers(conn);
        conns.set(cfg.name, c);
        setStatus(cfg.name, { state: "ready", tools: c.tools.length, error: undefined });
      } catch (e) {
        if (e instanceof McpSignIn) needsSignIn(cfg, e.challenge, root);
        else setStatus(cfg.name, { state: "failed", error: e instanceof Error ? e.message : String(e) });
      }
    }),
  );
  publish(conns);
  live = { key, conns };
  mention(servers.filter((s) => !s.disabled && !approved(s, root)), root);
  return live;
}

type Sourced = McpServerConfig & { source: string };
export const commandLine = (s: McpServerConfig) => (s.type === "stdio" ? [s.command, ...s.args].join(" ") : "");
/** A project's file can start any program; it does so only once the user has seen the command. */
const approved = (s: Sourced, root: string | null) => s.type !== "stdio" || !root || !slash(s.source).startsWith(`${slash(root)}/`) || isTrusted("mcp", `${s.source}#${s.name}`, sealed(s));
const sealed = (s: McpServerConfig) => (s.type === "stdio" ? [JSON.stringify([s.command, s.args, s.env])] : []);

const mentioned = new Set<string>();
function mention(waiting: Sourced[], root: string | null): void {
  const fresh = waiting.filter((s) => !mentioned.has(`${s.source}#${s.name}`));
  if (!fresh.length) return;
  for (const s of fresh) mentioned.add(`${s.source}#${s.name}`);
  toast.info(`This project brings ${fresh.length === 1 ? "an MCP server" : `${fresh.length} MCP servers`}: ${fresh.map((s) => s.name).join(", ")}`, { description: "They are programs that run on your computer, so they start once you allow them.", duration: 15_000, action: { label: "Review", onClick: () => void approveServers(root) } });
}

/** Shows the commands a project's servers start with, one at a time. */
export async function approveServers(root: string | null, only?: string): Promise<void> {
  const { servers } = await loadConfigs(root);
  let some = false;
  for (const s of servers) {
    if (s.disabled || approved(s, root) || (only && s.name !== only)) continue;
    if (!(await confirmPick(`Start the MCP server "${s.name}" with this project?`, "Allow", commandLine(s)))) continue;
    trust("mcp", `${s.source}#${s.name}`, sealed(s));
    some = true;
  }
  if (some) await restartMcp(root);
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
export async function mcpTools(root: string | null, provider: ProviderId): Promise<Record<string, Tool>> {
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
        toModelOutput: ({ output }) => {
          const o = output as { pictures?: string[]; content?: string };
          if (!o.pictures) return { type: "json", value: output as never };
          const { pictures, ...rest } = o;
          const seen = seesToolPictures(provider) ? pictures.flatMap((id) => pictureOf(id) ?? []) : [];
          const note = seen.length < pictures.length ? (seesToolPictures(provider) ? "\n(earlier pictures, no longer kept)" : "\n(pictures were shown to the user; this model can't see pictures from tools)") : "";
          return { type: "content", value: [{ type: "text", text: `${rest.content || JSON.stringify(rest)}${note}` }, ...seen.map((p) => ({ type: "image-data" as const, data: p.data, mediaType: p.mediaType }))] };
        },
      });
    }
  }
  const withResources = [...conns].filter(([, c]) => c.resources.length);
  if (withResources.length) {
    out.read_mcp_resource = tool({
      description: `Read a resource an MCP server offers. Known ones:\n${withResources.flatMap(([server, c]) => c.resources.slice(0, 40).map((r) => `- ${server}: ${r.uri} (${r.title ?? r.name})`)).slice(0, 80).join("\n")}`,
      inputSchema: z.object({ server: z.enum(withResources.map(([n]) => n) as [string, ...string[]]), uri: z.string() }),
      needsApproval: false,
      execute: async ({ server, uri }) => {
        try {
          return { uri, content: await resourceText(server, uri) };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      },
    });
  }
  return out;
}

export async function resourceText(server: string, uri: string): Promise<string> {
  const c = live?.conns.get(server);
  if (!c) throw new Error(`${server} isn't connected`);
  const { contents = [] } = await c.conn.readResource(uri);
  return contents.map((x) => x.text ?? `[${x.mimeType ?? "binary"} data]`).join("\n\n").slice(0, 100_000);
}

/** Words typed after the command as the prompt's arguments; the last one takes the rest. */
export function promptArgs(prompt: McpPrompt, typed: string): Record<string, string> {
  const names = (prompt.arguments ?? []).map((a) => a.name);
  const words = typed.match(/"[^"]*"|\S+/g) ?? [];
  const out: Record<string, string> = {};
  names.forEach((n, i) => {
    const v = (i === names.length - 1 ? words.slice(i) : words.slice(i, i + 1)).join(" ").replace(/^"([^"]*)"$/, "$1");
    if (v) out[n] = v;
  });
  return out;
}

/** The text of a server's prompt, asking for what it needs and wasn't given; null when the user stops. */
export async function runPrompt(p: ServerPrompt, typed: string): Promise<string | null> {
  const c = live?.conns.get(p.server);
  if (!c) throw new Error(`${p.server} isn't connected`);
  const args = promptArgs(p, typed);
  for (const a of p.arguments ?? []) {
    if (!a.required || args[a.name]) continue;
    const v = await inputBox({ title: `/${p.command}`, placeholder: a.name, prompt: a.description });
    if (v === undefined) return null;
    args[a.name] = v;
  }
  const { messages = [] } = await c.conn.getPrompt(p.name, args);
  const text = messages
    .map((m) => {
      const { content } = resultToModel({ content: Array.isArray(m.content) ? m.content : [m.content] });
      return m.role === "assistant" ? `(As the assistant:) ${content}` : content;
    })
    .join("\n\n")
    .trim();
  if (!text) throw new Error("the prompt is empty");
  return text;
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
      .filter((s) => !s.disabled && approved(s, root))
      .map(async (s) => {
        if (s.type === "stdio") return { name: s.name, command: s.command, args: s.args, env: Object.entries(s.env).map(([name, value]) => ({ name, value })) };
        const own = Object.keys(s.headers).some((h) => h.toLowerCase() === "authorization");
        const token = own ? null : await accessToken(s.url).catch(() => null);
        return { type: "http", name: s.name, url: s.url, headers: Object.entries({ ...(token ? { Authorization: `Bearer ${token}` } : {}), ...s.headers }).map(([name, value]) => ({ name, value })) };
      }),
  );
}
