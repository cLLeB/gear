// The parts of the Agent Client Protocol (v1) Gear speaks, and a pure
// reducer that turns an agent's session updates into a conversation.
// Reference: the @agentclientprotocol/sdk schema (protocol version 1).

export const PROTOCOL_VERSION = 1;

export type ToolKind = "read" | "edit" | "delete" | "move" | "search" | "execute" | "think" | "fetch" | "switch_mode" | "other";
export type ToolStatus = "pending" | "in_progress" | "completed" | "failed";
export type StopReason = "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled";

export type ContentBlock = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string } | { type: "resource_link"; uri: string; name: string } | { type: string; [k: string]: unknown };

export interface DiffContent {
  type: "diff";
  path: string;
  oldText?: string | null;
  newText: string;
}
export type ToolCallContent = { type: "content"; content: ContentBlock } | DiffContent | { type: "terminal"; terminalId: string };

export interface ToolCallFields {
  toolCallId: string;
  title?: string | null;
  kind?: ToolKind | null;
  status?: ToolStatus | null;
  content?: ToolCallContent[] | null;
  locations?: { path: string; line?: number | null }[] | null;
  rawInput?: unknown;
  /** A command's output as it runs, and how it ended (the agent's terminal_output extension). */
  _meta?: {
    terminal_output_delta?: { data?: string } | null;
    terminal_output?: { data?: string } | null;
    terminal_exit?: { exit_code?: number | null } | null;
    [k: string]: unknown;
  } | null;
}

export interface PlanEntry {
  content: string;
  priority: "high" | "medium" | "low";
  status: "pending" | "in_progress" | "completed";
}

export type SessionUpdate =
  | { sessionUpdate: "user_message_chunk" | "agent_message_chunk" | "agent_thought_chunk"; content: ContentBlock; messageId?: string | null }
  | (ToolCallFields & { sessionUpdate: "tool_call" | "tool_call_update" })
  | { sessionUpdate: "plan"; entries: PlanEntry[] }
  | { sessionUpdate: "current_mode_update"; currentModeId: string }
  | { sessionUpdate: string; [k: string]: unknown };

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
}

export interface PermissionRequest {
  sessionId: string;
  toolCall: ToolCallFields;
  options: PermissionOption[];
}

export type PermissionOutcome = { outcome: "cancelled" } | { outcome: "selected"; optionId: string };

export interface AuthMethod {
  id: string;
  name: string;
  description?: string | null;
  type?: string;
}

export interface InitializeResult {
  protocolVersion: number;
  agentCapabilities?: { loadSession?: boolean; promptCapabilities?: { image?: boolean; embeddedContext?: boolean }; mcpCapabilities?: { http?: boolean; sse?: boolean; acp?: boolean } };
  authMethods?: AuthMethod[];
  agentInfo?: { name: string; version?: string; title?: string } | null;
  /** Extensions the agent offers; steering is a message put into the running turn. */
  _meta?: { steering?: { supported?: boolean } } | null;
}

export interface NewSessionResult {
  sessionId: string;
  modes?: { currentModeId: string; availableModes: { id: string; name: string; description?: string | null }[] } | null;
  configOptions?: ConfigOption[] | null;
}

/** One value of a session setting the agent offers (a model, an effort level). */
export interface ConfigChoice {
  value: string;
  name: string;
  description?: string | null;
}

/** A session setting the agent offers: Claude Code's model, effort, fast mode… */
export interface ConfigOption {
  id: string;
  name: string;
  description?: string | null;
  category?: string | null;
  type: string;
  currentValue: string | boolean;
  options?: (ConfigChoice | { group?: string; name?: string; options: ConfigChoice[] })[];
}

/** The choices of a select setting, groups flattened. */
export function choicesOf(o: ConfigOption): ConfigChoice[] {
  return (o.options ?? []).flatMap((c) => ("options" in c && Array.isArray(c.options) ? c.options : [c as ConfigChoice]));
}

/** How full the agent's context is, and what the session has cost so far. */
export interface AgentUsage {
  used: number;
  size: number;
  cost?: { amount: number; currency: string } | null;
}

/** A plan limit, such as Claude's 5-hour and weekly limits. */
export interface QuotaMeter {
  label: string;
  usedPercent: number;
  resetsAt?: string | null;
}

/** The meters of a quota/status_update notification. */
export function quotaMeters(params: unknown): QuotaMeter[] {
  const pools = (params as { pools?: { meters?: unknown[] }[] } | null)?.pools ?? [];
  return pools.flatMap((p) => (Array.isArray(p.meters) ? p.meters : [])).flatMap((m) => {
    const x = m as { label?: unknown; usedPercent?: unknown; resetsAt?: unknown };
    return typeof x.label === "string" && typeof x.usedPercent === "number" ? [{ label: x.label, usedPercent: x.usedPercent, resetsAt: typeof x.resetsAt === "string" ? x.resetsAt : null }] : [];
  });
}

// ---------------------------------------------------------------- conversation

export interface ToolItem {
  kind: "tool";
  id: string;
  title: string;
  toolKind: ToolKind;
  status: ToolStatus;
  diffs: DiffContent[];
  text: string;
  locations: { path: string; line?: number | null }[];
  /** How a command ended, when the agent says. */
  exitCode?: number | null;
  /** Pictures the tool returned (a screenshot it read or took); not saved with the chat. */
  images?: { mimeType: string; data: string }[];
  /** A subagent's step: the id of the Task step that started that subagent. */
  parent?: string;
  /** A Task step's subagent's report to Claude. */
  report?: string;
}

/** Claude Code's notes on a tool call: the tool's name, and the Task step of the subagent that called it. */
const claudeMeta = (t: ToolCallFields) => (t._meta?.claudeCode ?? null) as { toolName?: unknown; parentToolUseId?: unknown } | null;

/** The steps of each subagent, by the id of the Task step that started it (in order). */
export function subagentSteps(items: Item[]): Map<string, ToolItem[]> {
  const ids = new Set(items.flatMap((x) => (x.kind === "tool" ? [x.id] : [])));
  const steps = new Map<string, ToolItem[]>();
  for (const x of items) if (x.kind === "tool" && x.parent && ids.has(x.parent)) steps.set(x.parent, [...(steps.get(x.parent) ?? []), x]);
  return steps;
}

export type Item =
  /** checkpoint: the turn this message started, to restore files to before it. */
  | {
      kind: "user";
      text: string;
      checkpoint?: number;
      /** How long the agent worked on it, once it has. */
      took?: number;
      /** Where the conversation can be forked to send this message differently: the agent's cursor before it, in the session that announced it. */
      cursor?: MessageCursor;
      /** Written in another client of the session: claude.ai or the Claude app, over Remote Control. */
      remote?: boolean;
    }
  | { kind: "agent"; text: string; /** The reply its last text came from. */ messageId?: string }
  | { kind: "thought"; text: string; messageId?: string }
  | ToolItem
  | { kind: "plan"; entries: PlanEntry[] }
  | { kind: "notice"; text: string; tone: "info" | "error" }
  /** Gear's answer to /status, as it was when asked. */
  | { kind: "status"; rows: { label: string; value: string }[] };

const blockText = (c: ContentBlock): string => (c.type === "text" && typeof c.text === "string" ? c.text : c.type === "resource_link" ? `[${String((c as { name?: string }).name ?? "")}]` : "");

function toolText(content: ToolCallContent[] | null | undefined): string {
  return (content ?? [])
    .filter((c): c is { type: "content"; content: ContentBlock } => c.type === "content")
    .map((c) => blockText(c.content))
    .filter(Boolean)
    .join("\n");
}

const imagesOf = (content: ToolCallContent[] | null | undefined): { mimeType: string; data: string }[] =>
  (content ?? []).flatMap((c) => (c.type === "content" && c.content.type === "image" && typeof c.content.data === "string" && typeof c.content.mimeType === "string" ? [{ mimeType: c.content.mimeType, data: c.content.data }] : []));

const diffsOf = (content: ToolCallContent[] | null | undefined): DiffContent[] => (content ?? []).filter((c): c is DiffContent => c.type === "diff");

/** Folds one update into the conversation; returns a new array (or the same one when nothing changes). */
export function applyUpdate(items: Item[], u: SessionUpdate): Item[] {
  switch (u.sessionUpdate) {
    case "agent_message_chunk":
    case "agent_thought_chunk":
    case "user_message_chunk": {
      const kind = u.sessionUpdate === "agent_message_chunk" ? "agent" : u.sessionUpdate === "agent_thought_chunk" ? "thought" : "user";
      const text = blockText((u as { content: ContentBlock }).content);
      if (!text) return items;
      const last = items[items.length - 1];
      const id = (u as { messageId?: string | null }).messageId ?? undefined;
      if (last && last.kind === kind) {
        // Two replies in a row are two paragraphs, not one run-on line.
        const next = kind === "agent" && id && (last as { messageId?: string }).messageId && id !== (last as { messageId?: string }).messageId;
        return [...items.slice(0, -1), { ...last, text: last.text + (next ? "\n\n" : "") + text, ...(kind !== "user" && id ? { messageId: id } : {}) } as Item];
      }
      return [...items, { kind, text, ...(kind !== "user" && id ? { messageId: id } : {}) } as Item];
    }
    case "tool_call":
    case "tool_call_update": {
      const t = u as ToolCallFields;
      // How a subagent hands its report back: it goes on the Task step, whose own
      // output only says where the report went.
      if (claudeMeta(t)?.toolName === "SubagentHandback") {
        const report = (t.rawInput as { message?: unknown } | null | undefined)?.message;
        const parent = claudeMeta(t)?.parentToolUseId;
        const k = items.findIndex((x) => x.kind === "tool" && x.id === parent);
        if (typeof report !== "string" || !report.trim() || k < 0) return items;
        return items.map((x, j) => (j === k ? { ...(x as ToolItem), report: report.trim() } : x));
      }
      const i = items.findIndex((x) => x.kind === "tool" && x.id === t.toolCallId);
      const prev = i >= 0 ? (items[i] as ToolItem) : null;
      const next: ToolItem = {
        kind: "tool",
        id: t.toolCallId,
        title: t.title ?? prev?.title ?? "Tool call",
        toolKind: t.kind ?? prev?.toolKind ?? "other",
        status: t.status ?? prev?.status ?? "pending",
        diffs: t.content ? diffsOf(t.content) : (prev?.diffs ?? []),
        // A command's live terminal carries no text of its own: keep what it printed.
        text: t.content ? toolText(t.content) || (t.content.some((c) => c.type === "terminal") ? (prev?.text ?? "") : "") : (prev?.text ?? ""),
        locations: t.locations ?? prev?.locations ?? [],
      };
      // Printed while running, then all of it once done.
      const out = t._meta?.terminal_output?.data;
      const more = t._meta?.terminal_output_delta?.data;
      if (typeof out === "string") next.text = out;
      else if (typeof more === "string") next.text += more;
      const exit = t._meta?.terminal_exit;
      if (exit) next.exitCode = exit.exit_code ?? null;
      else if (prev && "exitCode" in prev) next.exitCode = prev.exitCode;
      const images = t.content ? imagesOf(t.content) : [];
      if (images.length || prev?.images) next.images = images.length ? images : prev?.images;
      const parent = claudeMeta(t)?.parentToolUseId;
      if (typeof parent === "string" && parent) next.parent = parent;
      else if (prev?.parent) next.parent = prev.parent;
      if (prev?.report) next.report = prev.report;
      if (i < 0) return [...items, next];
      return [...items.slice(0, i), next, ...items.slice(i + 1)];
    }
    case "plan": {
      const entries = (u as { entries: PlanEntry[] }).entries ?? [];
      const i = items.map((x) => x.kind).lastIndexOf("plan");
      if (i >= 0) return [...items.slice(0, i), { kind: "plan", entries }, ...items.slice(i + 1)];
      return [...items, { kind: "plan", entries }];
    }
    default:
      return items;
  }
}

export interface MessageCursor {
  sessionId: string;
  id: string;
}

type Anchor = { type?: string; messageId?: string; toolCallId?: string; position?: string };

const isAnchor = (x: Item, a: Anchor) =>
  a.type === "tool_call" ? x.kind === "tool" && x.id === a.toolCallId : (a.type === "agent_message" && x.kind === "agent") || (a.type === "agent_thought" && x.kind === "thought") ? x.messageId === a.messageId : false;

/**
 * Gives a user message the cursor the agent announced before it (a
 * cursor_update with the fork capability). v1 doesn't echo the prompt, so the
 * agent places the cursor after the last thing it reported: it belongs to the
 * first message after that. Cursors that end the conversation ("after:") and
 * ones Gear can't place are let go.
 */
export function placeCursor(items: Item[], u: { cursorId?: unknown; anchor?: unknown; capabilities?: unknown }, sessionId: string): Item[] {
  const id = typeof u.cursorId === "string" ? u.cursorId : "";
  const anchor = (u.anchor ?? {}) as Anchor;
  if (!id.startsWith("before:") || !(u.capabilities as { fork?: unknown } | null)?.fork || anchor.position !== "after") return items;
  let at = items.length - 1;
  while (at >= 0 && !isAnchor(items[at], anchor)) at--;
  if (at < 0) return items;
  const k = items.findIndex((x, i) => i > at && x.kind === "user");
  const target = items[k];
  if (!target || target.kind !== "user" || target.cursor) return items;
  return items.map((x, i) => (i === k ? { ...target, cursor: { sessionId, id } } : x));
}

/**
 * The next message the agent predicts the user will send, from a
 * prompt_suggestions_update: the first suggestion's text on one line, or ""
 * when the agent withdrew its list (work started, or nothing follows).
 */
export function suggestedPrompt(u: { suggestions?: unknown }): string {
  const first = Array.isArray(u.suggestions) ? (u.suggestions[0] as { prompt?: unknown } | undefined) : undefined;
  const blocks = Array.isArray(first?.prompt) ? (first.prompt as { type?: unknown; text?: unknown }[]) : [];
  const text = blocks
    .filter((b) => b?.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("")
    .trim();
  // The box shows one line; a longer prediction is a draft to edit, not a hint.
  return text.includes("\n") || text.length > 200 ? "" : text;
}

/** The plain text of the agent's replies after the last user message (for one-shot helpers). */
export function lastAgentText(items: Item[]): string {
  const start = items.map((x) => x.kind).lastIndexOf("user") + 1;
  return items
    .slice(start)
    .filter((x): x is { kind: "agent"; text: string } => x.kind === "agent")
    .map((x) => x.text)
    .join("")
    .trim();
}

/** The option to pick for an automatic answer: allow-once when allowed, else reject-once (or the closest). */
export function autoAnswer(options: PermissionOption[], allow: boolean): PermissionOutcome {
  const order = allow ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
  for (const kind of order) {
    const o = options.find((x) => x.kind === kind);
    if (o) return { outcome: "selected", optionId: o.optionId };
  }
  return { outcome: "cancelled" };
}

/** JSON-RPC error codes ACP agents use for "sign in first". */
export const AUTH_REQUIRED = -32000;

export function isAuthError(e: unknown): boolean {
  const err = e as { code?: number; message?: string } | null;
  return !!err && (err.code === AUTH_REQUIRED || /auth(entication)? required|not (logged|signed) in|please (log|sign) ?in|\/login/i.test(err.message ?? ""));
}

// ---------------------------------------------------------------- questions

/** What the agent asks the user for (ACP elicitation): a form (Claude Code's questions, or an MCP server's),
 * or a page to open in the browser ("url" mode: signing in to an MCP server). */
export interface ElicitationRequest {
  sessionId: string;
  mode?: string;
  message: string;
  toolCallId?: string | null;
  requestedSchema?: { properties?: Record<string, unknown>; required?: string[] } | null;
  /** The page to open, in url mode. */
  url?: string;
  /** Names a url-mode request; the agent says when it's done with elicitation/complete. */
  elicitationId?: string;
}

/** A url-mode accept has no content: it only says the user opened the page. */
export type ElicitationResponse = { action: "accept"; content?: Record<string, string | number | boolean | string[]> } | { action: "decline" } | { action: "cancel" };

/** The MCP server a sign-in page is for, from Claude Code's "Authenticate with MCP server <name>". */
export function signInServer(message: string): string | null {
  return /MCP server\s+(.+?)\s*$/i.exec(message)?.[1] ?? null;
}

/** A page Gear opens for the agent: only web pages, never a file or a program. */
export function openablePage(url: string | undefined): URL | null {
  try {
    const u = new URL(url ?? "");
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
  } catch {
    return null;
  }
}

export interface FieldChoice {
  value: string;
  label: string;
  description?: string;
  /** A mockup or snippet that shows what the choice means. */
  preview?: string;
}

export interface FormField {
  key: string;
  kind: "one" | "many" | "text" | "number" | "bool";
  title: string;
  description?: string;
  choices: FieldChoice[];
  required: boolean;
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

function choicesFrom(list: unknown, names?: unknown): FieldChoice[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((c, i) => {
    if (typeof c === "string") return [{ value: c, label: str((names as unknown[] | undefined)?.[i]) ?? c }];
    const o = c as { const?: unknown; title?: unknown; description?: unknown; _meta?: Record<string, { preview?: unknown }> };
    if (o?.const === undefined) return [];
    const preview = Object.values(o._meta ?? {}).map((m) => str(m?.preview)).find(Boolean);
    return [{ value: String(o.const), label: str(o.title) ?? String(o.const), ...(str(o.description) ? { description: str(o.description) } : {}), ...(preview ? { preview } : {}) }];
  });
}

/** The fields of a form, in order, as Gear shows them. */
export function formFields(schema: ElicitationRequest["requestedSchema"]): FormField[] {
  const required = new Set(schema?.required ?? []);
  return Object.entries(schema?.properties ?? {}).map(([key, raw]) => {
    const p = (raw ?? {}) as { type?: unknown; title?: unknown; description?: unknown; oneOf?: unknown; anyOf?: unknown; enum?: unknown; enumNames?: unknown; items?: { anyOf?: unknown; oneOf?: unknown; enum?: unknown } };
    const base = { key, title: str(p.title) ?? key, ...(str(p.description) ? { description: str(p.description) } : {}), required: required.has(key) };
    if (p.type === "array") return { ...base, kind: "many", choices: choicesFrom(p.items?.anyOf ?? p.items?.oneOf ?? p.items?.enum) };
    const one = choicesFrom(p.oneOf ?? p.anyOf ?? p.enum, p.enumNames);
    if (one.length) return { ...base, kind: "one", choices: one };
    if (p.type === "boolean") return { ...base, kind: "bool", choices: [] };
    if (p.type === "number" || p.type === "integer") return { ...base, kind: "number", choices: [] };
    return { ...base, kind: "text", choices: [] };
  });
}

/** The answer to send: only fields the user filled in. */
export function formContent(fields: FormField[], values: Record<string, string | string[] | boolean>): Record<string, string | number | boolean | string[]> {
  const out: Record<string, string | number | boolean | string[]> = {};
  for (const f of fields) {
    const v = values[f.key];
    if (f.kind === "many") {
      if (Array.isArray(v) && v.length) out[f.key] = v;
    } else if (f.kind === "bool") {
      if (typeof v === "boolean") out[f.key] = v;
    } else if (typeof v === "string" && v.trim()) {
      out[f.key] = f.kind === "number" && Number.isFinite(Number(v)) ? Number(v) : f.kind === "one" ? v : v.trim();
    }
  }
  return out;
}
