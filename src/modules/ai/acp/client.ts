// A JSON-RPC 2.0 connection to one ACP agent process, carried over the
// backend's stdio host (src-tauri/src/modules/acp.rs).

import { Channel, invoke } from "@tauri-apps/api/core";
import { extraDirsOf } from "../lib/extraDirs";
import { answerMcp, IDE_SERVER, type McpEnvelope } from "./ideServer";
import { type AgentDef, directLaunch } from "./agents";
import { type ConfigOption, type ElicitationRequest, type ElicitationResponse, type InitializeResult, type NewSessionResult, type PermissionOutcome, type PermissionRequest, PROTOCOL_VERSION, type SessionUpdate, type StopReason } from "./protocol";

type AgentOutput = { kind: "message"; line: string } | { kind: "log"; line: string } | { kind: "exit"; code: number | null; stderr: string[] };

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/** The user's other folders for this project; agents that don't know the field ignore it. */
const extra = (cwd: string) => {
  const additionalDirectories = extraDirsOf(cwd === "." ? null : cwd);
  return additionalDirectories.length ? { additionalDirectories } : {};
};

export interface ClientHandlers {
  onUpdate: (sessionId: string, update: SessionUpdate) => void;
  onPermission: (req: PermissionRequest) => Promise<PermissionOutcome>;
  onElicitation: (req: ElicitationRequest) => Promise<ElicitationResponse>;
  /** The agent is done with a page it had the user open (a url-mode elicitation): the sign-in went through. */
  onElicitationDone?: (elicitationId: string) => void;
  readTextFile: (path: string, line?: number | null, limit?: number | null) => Promise<string>;
  writeTextFile: (path: string, content: string, sessionId: string) => Promise<void>;
  onLog?: (line: string) => void;
  /** Plan limits (Claude's 5-hour and weekly use), as the agent reports them. */
  onQuota?: (params: unknown) => void;
  /** The account the agent is signed in with, e.g. "Claude Pro · you@example.com". */
  onAccount?: (label: string) => void;
  /** Gear's IDE tools, for the folder of the session (see ideServer.ts). */
  ideRoot?: () => string | null;
  /** Whether to ask the agent for its guess at the user's next message. */
  suggestions?: () => boolean;
  onExit?: (code: number | null, stderr: string[]) => void;
}

let counter = 0;

export class AcpClient {
  readonly id: string;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
  private exited = false;
  private stopped = false;
  /** Starting, with another way to start left: an exit isn't final yet. */
  private retries = false;
  private stderr: string[] = [];
  info: InitializeResult | null = null;

  constructor(
    private readonly def: AgentDef,
    private readonly handlers: ClientHandlers,
  ) {
    this.id = `${def.id}-${Date.now().toString(36)}-${++counter}`;
  }

  get alive(): boolean {
    return !this.exited;
  }

  async start(cwd: string | null): Promise<InitializeResult> {
    const { fallback, launch } = this.def;
    // The adapter npx downloaded before, started with node: npx itself takes seconds.
    const direct = await directLaunch(this.def);
    if (direct) {
      this.retries = true;
      try {
        return await this.launch(cwd, direct.args, direct.program);
      } catch (e) {
        // Broken or missing after all: npx sets it up again.
        if (!this.exited || this.stopped) throw e;
        await invoke("acp_stop", { id: this.id }).catch(() => {});
        this.exited = false;
        this.stderr = [];
      } finally {
        this.retries = false;
      }
    }
    if (!fallback) return this.launch(cwd, launch.args);
    this.retries = true;
    try {
      return await this.launch(cwd, launch.args);
    } catch (e) {
      // `name@*` has a folder of its own, takes any version already there and
      // needs no network, so npm has nothing to replace or look up.
      if (!this.exited || this.stopped || !this.stderr.some((l) => /^npm (error|ERR!)/.test(l))) throw e;
      await invoke("acp_stop", { id: this.id }).catch(() => {});
      this.retries = false;
      this.exited = false;
      this.stderr = [];
      return await this.launch(cwd, fallback);
    } finally {
      this.retries = false;
    }
  }

  private async launch(cwd: string | null, args: string[], program = this.def.launch.program): Promise<InitializeResult> {
    const channel = new Channel<AgentOutput>();
    channel.onmessage = (m) => this.onOutput(m);
    await invoke("acp_start", { id: this.id, program, args, cwd, env: this.def.env ?? null, onOutput: channel });
    this.info = await this.request<InitializeResult>("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      // terminal_output_delta: a command's output streams in while it runs.
      // session.cursors: where the conversation can be forked, to send a message again differently.
      // elicitation.form: Claude Code asks its questions (and MCP servers theirs) as forms;
      // elicitation.url: it asks Gear to open an MCP server's sign-in page.
      // session.promptSuggestions: after each reply, the message the user will likely send next
      // (a small extra request per turn, so only while the user wants suggestions).
      clientCapabilities: {
        fs: { readTextFile: true, writeTextFile: true },
        terminal: false,
        session: { cursors: {}, ...(this.handlers.suggestions?.() ? { promptSuggestions: {} } : {}) },
        elicitation: { form: {}, url: {} },
        _meta: { terminal_output_delta: true },
      },
      clientInfo: { name: "gear", title: "Gear", version: "1" },
    });
    return this.info;
  }

  newSession(cwd: string): Promise<NewSessionResult> {
    return this.mcpServers(cwd).then((mcpServers) => this.request<NewSessionResult>("session/new", { cwd, mcpServers, ...extra(cwd) }));
  }

  /** The workspace's MCP servers (.mcp.json), limited to transports the agent supports, and Gear's own IDE tools. */
  private async mcpServers(cwd: string): Promise<unknown[]> {
    const caps = this.info?.agentCapabilities?.mcpCapabilities as { http?: boolean; acp?: boolean } | undefined;
    const ide = caps?.acp === true && this.handlers.ideRoot ? [IDE_SERVER] : [];
    try {
      const { acpMcpServers } = await import("../mcp/manager");
      return [...ide, ...(await acpMcpServers(cwd === "." ? null : cwd)).filter((s) => caps?.http === true || !(s as { type?: string }).type)];
    } catch {
      return ide;
    }
  }

  /** Reopen an earlier session; the agent replays its history as session updates first. */
  loadSession(sessionId: string, cwd: string): Promise<Partial<NewSessionResult> | null> {
    return this.mcpServers(cwd).then((mcpServers) =>
      this.request<Partial<NewSessionResult> | null>("session/load", { sessionId, cwd, mcpServers, ...extra(cwd) }),
    );
  }

  /** A new session holding `sessionId`'s conversation up to its cursor `cursorId`, or all of it. */
  forkSession(sessionId: string, cwd: string, cursorId?: string): Promise<NewSessionResult> {
    return this.mcpServers(cwd).then((mcpServers) => this.request<NewSessionResult>("session/fork", { sessionId, cwd, ...(cursorId ? { cursorId } : {}), mcpServers, ...extra(cwd) }));
  }

  /** Let the agent drop a session it holds; agents without it keep it until they stop. */
  async closeSession(sessionId: string): Promise<void> {
    await this.request("session/close", { sessionId }).catch(() => {});
  }

  authenticate(methodId: string): Promise<unknown> {
    return this.request("authenticate", { methodId });
  }

  async prompt(sessionId: string, prompt: { type: string; [k: string]: unknown }[]): Promise<StopReason> {
    const r = await this.request<{ stopReason: StopReason }>("session/prompt", { sessionId, prompt });
    return r.stopReason;
  }

  get canSteer(): boolean {
    return this.info?._meta?.steering?.supported === true;
  }

  /** Put a message into the running turn. False when no turn was running any more: send it as a prompt. */
  async steer(sessionId: string, prompt: { type: string; [k: string]: unknown }[]): Promise<boolean> {
    const r = await this.request<{ outcome?: string }>("_session/steering", { sessionId, prompt, _meta: { steering: { idleBehavior: "promptRequired" } } });
    return r?.outcome !== "promptRequired";
  }

  cancel(sessionId: string): void {
    this.notify("session/cancel", { sessionId });
  }

  setMode(sessionId: string, modeId: string): Promise<unknown> {
    return this.request("session/set_mode", { sessionId, modeId });
  }

  /** Change a session setting (model, effort…); answers with all of them as they are now. */
  async setConfigOption(sessionId: string, configId: string, value: string | boolean): Promise<ConfigOption[] | null> {
    const r = await this.request<{ configOptions?: ConfigOption[] } | null>("session/set_config_option", { sessionId, configId, value });
    return r?.configOptions ?? null;
  }

  async stop(): Promise<void> {
    this.failPending(new RpcError("The agent was stopped.", -1));
    this.exited = true;
    this.stopped = true;
    await invoke("acp_stop", { id: this.id }).catch(() => {});
  }

  request<T>(method: string, params: unknown): Promise<T> {
    if (this.exited) return Promise.reject(new RpcError(this.exitMessage(), -1));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.send({ jsonrpc: "2.0", id, method, params }).catch((e) => {
        this.pending.delete(id);
        reject(e);
      });
    });
  }

  notify(method: string, params: unknown): void {
    if (!this.exited) void this.send({ jsonrpc: "2.0", method, params }).catch(() => {});
  }

  private send(msg: unknown): Promise<void> {
    return invoke("acp_send", { id: this.id, line: JSON.stringify(msg) });
  }

  private onOutput(m: AgentOutput): void {
    if (m.kind === "log") {
      this.stderr = [...this.stderr.slice(-59), m.line];
      this.handlers.onLog?.(m.line);
      return;
    }
    if (m.kind === "exit") {
      this.exited = true;
      this.stderr = m.stderr.length ? m.stderr : this.stderr;
      this.failPending(new RpcError(this.exitMessage(m.code), -1));
      if (!this.retries) this.handlers.onExit?.(m.code, this.stderr);
      return;
    }
    let msg: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string; data?: unknown } };
    try {
      msg = JSON.parse(m.line);
    } catch {
      // Agents occasionally print non-protocol lines to stdout; skip them.
      this.handlers.onLog?.(m.line);
      return;
    }
    if (msg.method && msg.id !== undefined) void this.answer(msg.id, msg.method, msg.params);
    else if (msg.method) this.onNotification(msg.method, msg.params);
    else if (msg.id !== undefined) {
      const p = this.pending.get(Number(msg.id));
      if (!p) return;
      this.pending.delete(Number(msg.id));
      if (msg.error) p.reject(new RpcError(msg.error.message, msg.error.code, msg.error.data));
      else p.resolve(msg.result);
    }
  }

  private onNotification(method: string, params: unknown): void {
    if (method === "session/update") {
      const p = params as { sessionId: string; update: SessionUpdate };
      if (p?.update) this.handlers.onUpdate(p.sessionId, p.update);
    } else if (method === "quota/status_update") this.handlers.onQuota?.(params);
    else if (method === "elicitation/complete") {
      const id = (params as { elicitationId?: unknown } | null)?.elicitationId;
      if (typeof id === "string") this.handlers.onElicitationDone?.(id);
    }
    else if (method === "auth/status_update") {
      const a = (params as { accounts?: { label?: string; email?: string; active?: boolean }[] } | null)?.accounts?.find((x) => x.active);
      if (a?.label) this.handlers.onAccount?.(a.email ? `${a.label} · ${a.email}` : a.label);
    }
  }

  /** Requests the agent makes of Gear. */
  private async answer(id: number | string, method: string, params: unknown): Promise<void> {
    const p = (params ?? {}) as Record<string, unknown>;
    try {
      let result: unknown;
      switch (method) {
        case "session/request_permission":
          result = { outcome: await this.handlers.onPermission(p as unknown as PermissionRequest) };
          break;
        case "elicitation/create":
          // Forms, and pages to open (url mode); any other kind is declined.
          result = p.mode && p.mode !== "form" && p.mode !== "url" ? { action: "decline" } : await this.handlers.onElicitation(p as unknown as ElicitationRequest);
          break;
        case "fs/read_text_file":
          result = { content: await this.handlers.readTextFile(String(p.path), p.line as number | null, p.limit as number | null) };
          break;
        case "mcp/message": {
          // Gear's IDE tools, asked for over this connection.
          if (p.serverId !== IDE_SERVER.serverId || !this.handlers.ideRoot) {
            await this.send({ jsonrpc: "2.0", id, error: { code: -32002, message: `No MCP server ${String(p.serverId)}` } });
            return;
          }
          result = await answerMcp(p as McpEnvelope, this.handlers.ideRoot());
          break;
        }
        case "fs/write_text_file":
          await this.handlers.writeTextFile(String(p.path), String(p.content ?? ""), String(p.sessionId ?? ""));
          result = {};
          break;
        default:
          await this.send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Gear does not support ${method}` } });
          return;
      }
      await this.send({ jsonrpc: "2.0", id, result });
    } catch (e) {
      await this.send({ jsonrpc: "2.0", id, error: { code: -32603, message: e instanceof Error ? e.message : String(e) } }).catch(() => {});
    }
  }

  private failPending(e: Error): void {
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }

  private exitMessage(code?: number | null): string {
    const tail = this.stderr.filter((l) => l.trim()).slice(-6).join("\n");
    return `${this.def.name} stopped${code !== undefined && code !== null ? ` (exit code ${code})` : ""}.${tail ? `\n${tail}` : ""}`;
  }
}

/** Reads a text file the way ACP asks: optional 1-based start line and line count. */
export function sliceLines(text: string, line?: number | null, limit?: number | null): string {
  if (!line && !limit) return text;
  const lines = text.split("\n");
  const start = Math.max(0, (line ?? 1) - 1);
  return lines.slice(start, limit ? start + limit : undefined).join("\n");
}
