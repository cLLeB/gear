// Minimal Model Context Protocol client: initialize, list tools, call tools.
// Two transports: stdio (a local process, run through the backend's stdio
// host in src-tauri/src/modules/acp.rs) and streamable HTTP (remote servers,
// through the backend's HTTP proxy so CORS doesn't apply).

import { Channel, invoke } from "@tauri-apps/api/core";
import { createProxyFetch } from "../lib/proxyFetch";
import { keepPicture } from "../lib/toolPictures";
import { accessToken, type Challenge, parseChallenge } from "./auth";
import type { McpServerConfig } from "./config";

export const MCP_PROTOCOL_VERSION = "2025-11-25";
const REQUEST_TIMEOUT = 120_000;

export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; title?: string };
}

export interface McpContent {
  type: string;
  text?: string;
  mimeType?: string;
  data?: string;
  resource?: { uri?: string; text?: string; mimeType?: string; blob?: string };
}

export interface McpPrompt {
  name: string;
  title?: string;
  description?: string;
  arguments?: { name: string; description?: string; required?: boolean }[];
}

export interface McpResource {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

export interface McpCallResult {
  content?: McpContent[];
  structuredContent?: unknown;
  isError?: boolean;
}

type JsonRpc = { jsonrpc: "2.0"; id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string } };

interface Transport {
  /** Something the server says without being asked. */
  onNotice?: (method: string) => void;
  send(msg: JsonRpc): Promise<JsonRpc | null>;
  close(): Promise<void>;
}

export class McpError extends Error {}

/** The server wants the user to sign in (again), or to allow more. */
export class McpSignIn extends McpError {
  constructor(
    server: string,
    readonly challenge: Challenge,
  ) {
    super(challenge.error === "insufficient_scope" ? `${server} needs more permission: the user has to sign in again` : `${server} needs the user to sign in (command palette → "AI: MCP servers…")`);
  }
}

const withTimeout = <T,>(p: Promise<T>, what: string): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new McpError(`${what} timed out`)), REQUEST_TIMEOUT))]);

let seq = 0;

/** A folder as the protocol names it. */
export function rootOf(path: string): { uri: string; name: string } {
  const p = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return { uri: `file://${p.startsWith("/") ? "" : "/"}${p.split("/").map(encodeURIComponent).join("/").replace(/^([A-Za-z])%3A/, "$1:")}`, name: p.split("/").pop() ?? p };
}

/** A local server process speaking newline-delimited JSON-RPC on stdio. */
class StdioTransport implements Transport {
  onNotice?: (method: string) => void;
  private root: string | null = null;
  private readonly id = `mcp-${Date.now().toString(36)}-${++seq}`;
  private pending = new Map<number | string, (m: JsonRpc) => void>();
  private exited: string | null = null;
  private stderr: string[] = [];

  constructor(private readonly cfg: Extract<McpServerConfig, { type: "stdio" }>) {}

  async start(cwd: string | null): Promise<void> {
    this.root = cwd;
    const ch = new Channel<{ kind: "message"; line: string } | { kind: "log"; line: string } | { kind: "exit"; code: number | null; stderr: string[] }>();
    ch.onmessage = (m) => {
      if (m.kind === "log") this.stderr = [...this.stderr.slice(-19), m.line];
      else if (m.kind === "exit") {
        this.exited = `${this.cfg.name} exited${m.code != null ? ` (code ${m.code})` : ""}${this.stderr.length ? `: ${this.stderr.slice(-3).join(" ")}` : ""}`;
        for (const r of this.pending.values()) r({ jsonrpc: "2.0", error: { code: -1, message: this.exited } });
        this.pending.clear();
      } else {
        let msg: JsonRpc;
        try {
          msg = JSON.parse(m.line);
        } catch {
          return;
        }
        if (msg.id !== undefined && !msg.method) {
          this.pending.get(msg.id)?.(msg);
          this.pending.delete(msg.id);
        } else if (msg.method && msg.id !== undefined) {
          // Where the work is, and that Gear is alive; the rest (sampling…) isn't offered.
          const reply =
            msg.method === "ping" ? { result: {} } : msg.method === "roots/list" ? { result: { roots: this.root ? [rootOf(this.root)] : [] } } : { error: { code: -32601, message: "not supported by Gear" } };
          void invoke("acp_send", { id: this.id, line: JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...reply }) });
        } else if (msg.method) this.onNotice?.(msg.method);
      }
    };
    await invoke("acp_start", { id: this.id, program: this.cfg.command, args: this.cfg.args, cwd: this.cfg.cwd ?? cwd, env: this.cfg.env, onOutput: ch });
  }

  send(msg: JsonRpc): Promise<JsonRpc | null> {
    if (this.exited) return Promise.reject(new McpError(this.exited));
    const line = JSON.stringify(msg);
    if (msg.id === undefined) return invoke("acp_send", { id: this.id, line }).then(() => null);
    return new Promise((resolve, reject) => {
      this.pending.set(msg.id!, resolve);
      invoke("acp_send", { id: this.id, line }).catch((e) => {
        this.pending.delete(msg.id!);
        reject(e);
      });
    });
  }

  async close(): Promise<void> {
    await invoke("acp_stop", { id: this.id }).catch(() => {});
  }
}

const httpFetch = createProxyFetch({ allowPrivateNetwork: true });

/** Reads the JSON-RPC response with `id` out of a response body that is JSON or an SSE stream. */
export async function readRpcResponse(res: Response, id: number | string | undefined): Promise<JsonRpc | null> {
  const type = res.headers.get("content-type") ?? "";
  if (res.status === 202 || id === undefined) return null;
  if (!type.includes("text/event-stream")) return (await res.json()) as JsonRpc;
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let cut: number;
    while ((cut = buf.search(/\r?\n\r?\n/)) >= 0) {
      const event = buf.slice(0, cut);
      buf = buf.slice(cut).replace(/^\r?\n\r?\n/, "");
      const data = event
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (!data) continue;
      try {
        const msg = JSON.parse(data) as JsonRpc;
        if (msg.id === id && !msg.method) {
          void reader.cancel().catch(() => {});
          return msg;
        }
      } catch {
        /* keep-alive or partial */
      }
    }
    if (done) throw new McpError("stream ended without a response");
  }
}

/** A remote server over streamable HTTP. */
class HttpTransport implements Transport {
  onNotice?: (method: string) => void;
  private session: string | null = null;
  protocol = MCP_PROTOCOL_VERSION;

  constructor(private readonly cfg: Extract<McpServerConfig, { type: "http" }>) {}

  async send(msg: JsonRpc): Promise<JsonRpc | null> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": this.protocol,
      ...this.cfg.headers,
    };
    if (this.session) headers["mcp-session-id"] = this.session;
    // A token in the config is the user's own choice.
    const own = Object.keys(this.cfg.headers).some((h) => h.toLowerCase() === "authorization");
    const send = (token: string | null) => httpFetch(this.cfg.url, { method: "POST", headers: token ? { ...headers, authorization: `Bearer ${token}` } : headers, body: JSON.stringify(msg) });
    let res = await send(own ? null : await accessToken(this.cfg.url));
    if (res.status === 401 && !own) {
      const token = await accessToken(this.cfg.url, true);
      if (token) res = await send(token);
    }
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.session = sid;
    const challenge = parseChallenge(res.headers.get("www-authenticate"));
    if (!own && (res.status === 401 || (res.status === 403 && challenge.error === "insufficient_scope"))) throw new McpSignIn(this.cfg.name, challenge);
    if (res.status === 401 || res.status === 403)
      throw new McpError(`${this.cfg.name}: not authorized (HTTP ${res.status}) — add the server's token under "headers" in .mcp.json`);
    if (!res.ok && res.status !== 202) throw new McpError(`${this.cfg.name}: HTTP ${res.status}`);
    return readRpcResponse(res, msg.id);
  }

  async close(): Promise<void> {
    if (!this.session) return;
    const token = await accessToken(this.cfg.url).catch(() => null);
    await httpFetch(this.cfg.url, { method: "DELETE", headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "mcp-session-id": this.session, ...this.cfg.headers } }).catch(() => {});
  }
}

/** One connected MCP server. */
export class McpConnection {
  private nextId = 1;
  serverName = "";
  /** The server said its tools, prompts or resources changed. */
  changed = false;
  private offers: { tools?: unknown; prompts?: unknown; resources?: unknown } = {};
  instructions = "";

  private constructor(
    readonly config: McpServerConfig,
    private readonly transport: Transport,
  ) {}

  static async connect(config: McpServerConfig, cwd: string | null): Promise<McpConnection> {
    let transport: Transport;
    if (config.type === "stdio") {
      const t = new StdioTransport(config);
      await t.start(cwd);
      transport = t;
    } else transport = new HttpTransport(config);
    const conn = new McpConnection(config, transport);
    try {
      const init = await conn.request<{ protocolVersion?: string; serverInfo?: { name?: string }; instructions?: string; capabilities?: McpConnection["offers"] }>("initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: config.type === "stdio" ? { roots: {} } : {},
        clientInfo: { name: "gear", title: "Gear", version: "1" },
      });
      if (transport instanceof HttpTransport && init.protocolVersion) transport.protocol = init.protocolVersion;
      conn.serverName = init.serverInfo?.name ?? config.name;
      conn.instructions = init.instructions ?? "";
      conn.offers = init.capabilities ?? {};
      transport.onNotice = (m) => {
        if (/^notifications\/(tools|prompts|resources)\/list_changed$/.test(m)) conn.changed = true;
      };
      await transport.send({ jsonrpc: "2.0", method: "notifications/initialized" });
      return conn;
    } catch (e) {
      await transport.close();
      throw e;
    }
  }

  async request<T>(method: string, params?: unknown): Promise<T> {
    const id = this.nextId++;
    const res = await withTimeout(this.transport.send({ jsonrpc: "2.0", id, method, params }), `${this.config.name} ${method}`);
    if (!res) throw new McpError(`${this.config.name}: no response to ${method}`);
    if (res.error) throw new McpError(`${this.config.name}: ${res.error.message}`);
    return res.result as T;
  }

  async listTools(): Promise<McpTool[]> {
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.request<{ tools?: McpTool[]; nextCursor?: string }>("tools/list", cursor ? { cursor } : {});
      tools.push(...(page.tools ?? []));
      cursor = page.nextCursor;
    } while (cursor && tools.length < 500);
    return tools;
  }

  private async listAll<T>(method: string, field: string): Promise<T[]> {
    const out: T[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.request<Record<string, unknown> & { nextCursor?: string }>(method, cursor ? { cursor } : {});
      out.push(...((page[field] as T[] | undefined) ?? []));
      cursor = page.nextCursor;
    } while (cursor && out.length < 500);
    return out;
  }

  /** Extras: a server that offers them badly still has working tools. */
  listPrompts = (): Promise<McpPrompt[]> => (this.offers.prompts ? this.listAll<McpPrompt>("prompts/list", "prompts").catch(() => []) : Promise.resolve([]));
  listResources = (): Promise<McpResource[]> => (this.offers.resources ? this.listAll<McpResource>("resources/list", "resources").catch(() => []) : Promise.resolve([]));

  getPrompt(name: string, args: Record<string, string>): Promise<{ messages?: { role: string; content: McpContent | McpContent[] }[] }> {
    return this.request("prompts/get", { name, arguments: args });
  }

  readResource(uri: string): Promise<{ contents?: { uri?: string; mimeType?: string; text?: string; blob?: string }[] }> {
    return this.request("resources/read", { uri });
  }

  callTool(name: string, args: unknown): Promise<McpCallResult> {
    return this.request<McpCallResult>("tools/call", { name, arguments: args ?? {} });
  }

  close(): Promise<void> {
    return this.transport.close();
  }
}

/** Flattens a tool result into what the model reads. */
/** Keeps the pictures of a result for this run; the chat stores only their ids. */
function pictures(r: McpCallResult): string[] {
  const found = (r.content ?? []).flatMap((c) => {
    const data = c.data ?? c.resource?.blob;
    const type = c.mimeType ?? c.resource?.mimeType ?? "";
    return data && /^image\/(png|jpe?g|gif|webp)$/.test(type) && data.length < 7_000_000 ? [keepPicture(data, type)] : [];
  });
  return found.slice(0, 4);
}

export function resultToModel(r: McpCallResult): { error?: string; content: string; pictures?: string[] } {
  const parts: string[] = [];
  const shown = pictures(r);
  for (const c of r.content ?? []) {
    if (c.type === "text" && c.text) parts.push(c.text);
    else if (c.type === "resource" && c.resource) parts.push(c.resource.text ?? `[resource ${c.resource.uri ?? ""}]`);
    else if (c.type === "image" && !shown.length) parts.push(`[image ${c.mimeType ?? ""} omitted]`);
    else if (c.type === "resource_link") parts.push(`[resource ${(c as { uri?: string }).uri ?? ""}]`);
  }
  if (!parts.length && r.structuredContent !== undefined) parts.push(JSON.stringify(r.structuredContent));
  const content = parts.join("\n\n").slice(0, 100_000);
  return { ...(r.isError ? { error: content || "the tool reported an error" } : {}), content, ...(shown.length ? { pictures: shown } : {}) };
}
