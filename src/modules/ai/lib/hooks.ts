// Commands the user keeps for certain moments of the AI's work: before or
// after a tool, when a message is sent, when a turn ends. Written as for
// Claude Code, in the same files, so existing ones work.

import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { toast } from "sonner";
import { create } from "zustand";
import type { PatternRule } from "./denyRules";
import { claudeName } from "./denyRules";
import { originOf } from "./isolated";
import { native } from "./native";
import { normalize, usePermissions } from "./permissions";
import { isTrusted, trust } from "./projectTrust";

export type HookEvent = "PreToolUse" | "PostToolUse" | "UserPromptSubmit" | "SessionStart" | "Stop" | "SubagentStop" | "Notification";
export const HOOK_EVENTS: HookEvent[] = ["PreToolUse", "PostToolUse", "UserPromptSubmit", "SessionStart", "Stop", "SubagentStop", "Notification"];

export interface Hook {
  event: HookEvent;
  matcher: string;
  command: string;
  shell?: string;
  timeoutMs: number;
  background: boolean;
  file: string;
}

export interface AgentSettings {
  root: string | null;
  home: string;
  deny: PatternRule[];
  ask: PatternRule[];
  hooks: Hook[];
  /** Files whose hooks wait for the user's yes. */
  waiting: { file: string; hooks: Hook[] }[];
}

/** For the hooks list in the palette. */
export const useAgentSettings = create<AgentSettings>(() => ({ root: null, home: "", deny: [], ask: [], hooks: [], waiting: [] }));

const slash = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
const table = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function parseSettings(text: string, file: string): { deny: string[]; ask: string[]; hooks: Hook[]; off: boolean; broken?: boolean } {
  let raw: Record<string, unknown>;
  try {
    raw = table(JSON.parse(text));
  } catch {
    return { deny: [], ask: [], hooks: [], off: false, broken: !!text.trim() };
  }
  const hooks: Hook[] = [];
  for (const event of HOOK_EVENTS)
    for (const group of Array.isArray(table(raw.hooks)[event]) ? (table(raw.hooks)[event] as unknown[]) : []) {
      const g = table(group);
      for (const h of Array.isArray(g.hooks) ? g.hooks.map(table) : []) {
        // "prompt", "http" and other kinds need Claude Code itself.
        if ((h.type ?? "command") !== "command" || typeof h.command !== "string" || !h.command.trim()) continue;
        // Gear's own, for Claude Code in a terminal: it tells this very window what goes on.
        if (/ __gear_notify /.test(h.command)) continue;
        const args = strings(h.args);
        hooks.push({
          event,
          matcher: typeof g.matcher === "string" ? g.matcher : "",
          command: args.length ? [h.command, ...args.map((a) => `'${a.replace(/'/g, "'\\''")}'`)].join(" ") : h.command,
          shell: typeof h.shell === "string" ? h.shell : undefined,
          timeoutMs: (typeof h.timeout === "number" ? h.timeout : 60) * 1000,
          background: h.async === true,
          file,
        });
      }
    }
  const p = table(raw.permissions);
  return { deny: strings(p.deny), ask: strings(p.ask), hooks, off: raw.disableAllHooks === true };
}

/** Empty and "*" match everything, plain names exactly, anything else as a pattern. */
export function matches(matcher: string, values: readonly string[]): boolean {
  const m = matcher.trim();
  if (!m || m === "*") return true;
  if (/^[\w\s,|-]+$/.test(m)) return m.split(/[|,]/).some((x) => values.includes(x.trim()));
  try {
    const re = new RegExp(`^(?:${m})$`);
    return values.some((v) => re.test(v));
  } catch {
    return false;
  }
}

export const hookLines = (hooks: readonly Hook[]) => hooks.map((h) => `${h.event} [${h.matcher || "*"}] ${h.command}`);

let loadedAt = 0;
const loading = new Map<string | null, Promise<AgentSettings>>();
const complained = new Set<string>();

export function loadAgentSettings(of: string | null, force = false): Promise<AgentSettings> {
  const root = originOf(of);
  const now = useAgentSettings.getState();
  if (!force && now.root === root && Date.now() - loadedAt < 5_000) return Promise.resolve(now);
  const running = loading.get(root);
  if (running) return running;
  const load = (async () => {
    const home = slash(await homeDir().catch(() => ""));
    const base = root ? slash(root) : null;
    // The user's own Gear file needs no question; the others were written for another app or by someone else.
    const files = [`${home}/.gear/settings.json`, `${home}/.claude/settings.json`, ...(base && base !== home ? [`${base}/.claude/settings.json`, `${base}/.claude/settings.local.json`, `${base}/.gear/settings.json`] : [])];
    const next: AgentSettings = { root, home, deny: [], ask: [], hooks: [], waiting: [] };
    let off = false;
    for (const [i, file] of files.entries()) {
      const r = await native.readFile(file).catch(() => null);
      if (r?.kind !== "text") continue;
      const s = parseSettings(r.content, file);
      if (s.broken && !complained.has(file)) {
        complained.add(file);
        toast.error("A settings file can't be read", { description: `${file.replace(home, "~")} isn't valid JSON, so its hooks and "never allow" rules don't apply.`, duration: 15_000 });
      }
      const from = i < 2 ? (base ?? home) : (base as string);
      next.deny.push(...s.deny.map((text) => ({ text, base: from })));
      next.ask.push(...s.ask.map((text) => ({ text, base: from })));
      if (i < 2) off ||= s.off;
      if (!s.hooks.length) continue;
      if (i === 0 || isTrusted("hooks", file, hookLines(s.hooks))) next.hooks.push(...s.hooks);
      else next.waiting.push({ file, hooks: s.hooks });
    }
    if (off) next.hooks = [];
    loadedAt = Date.now();
    useAgentSettings.setState(next);
    return next;
  })().finally(() => loading.delete(root));
  loading.set(root, load);
  return load;
}

/** The user's "Never allow" choices for this project, with those from the settings files. */
export function denyRulesFor(s: AgentSettings, root: string | null): PatternRule[] {
  const home = originOf(root);
  const mine = home ? usePermissions.getState().never.filter((r) => normalize(r.root) === normalize(home)).map((r) => ({ text: r.rule, base: slash(home) })) : [];
  return inCopy([...mine, ...s.deny], home, root);
}

/** In a copy of the project, "src/x" means the copy's. */
export function inCopy(rules: PatternRule[], home: string | null, root: string | null): PatternRule[] {
  return home && root && home !== root ? rules.map((r) => (normalize(r.base) === normalize(home) ? { ...r, base: slash(root) } : r)) : rules;
}

export function approveHooks(file: string, hooks: readonly Hook[]): void {
  trust("hooks", file, hookLines(hooks));
  loadedAt = 0;
}

const mentioned = new Set<string>();
/** Says once that a project brings hooks, so they aren't silently ignored. */
export function mentionWaiting(s: AgentSettings, review: () => void): void {
  const fresh = s.waiting.filter((w) => !mentioned.has(w.file));
  if (!fresh.length) return;
  for (const w of fresh) mentioned.add(w.file);
  const n = fresh.reduce((sum, w) => sum + w.hooks.length, 0);
  toast.info(`${n} hook${n === 1 ? "" : "s"} waiting for your OK`, { description: `Commands from ${fresh.map((w) => w.file.replace(s.home, "~")).join(", ")} that run while the AI works. They stay off until you look.`, duration: 15_000, action: { label: "Review", onClick: review } });
}

// ── running ───────────────────────────────────────────────────────────────

export interface HookVerdict {
  /** Why it was blocked. */
  block?: string;
  decision?: "allow" | "ask";
  reason?: string;
  context: string[];
  /** Stop working altogether. */
  halt?: string;
}

interface Output {
  exit_code: number | null;
  stdout: string;
  stderr: string;
  timed_out: boolean;
}

/** What one hook said, from its exit code and output. */
export function readVerdict(event: HookEvent, o: Output): HookVerdict & { failed?: string } {
  const v: HookVerdict & { failed?: string } = { context: [] };
  if (o.timed_out) return { ...v, failed: "took too long and was stopped" };
  if (o.exit_code === 2) return { ...v, block: o.stderr.trim() || "a hook said no" };
  if (o.exit_code !== 0) return { ...v, failed: o.stderr.trim().slice(0, 300) || `exit code ${o.exit_code}` };
  const out = o.stdout.trim();
  if (!out.startsWith("{")) return out && (event === "UserPromptSubmit" || event === "SessionStart") ? { ...v, context: [out] } : v;
  let j: Record<string, unknown>;
  try {
    j = table(JSON.parse(out));
  } catch {
    return v;
  }
  const text = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : undefined);
  const s = table(j.hookSpecificOutput);
  if (j.continue === false) v.halt = text(j.stopReason) ?? "a hook stopped the work";
  if (text(j.systemMessage)) toast.info(text(j.systemMessage));
  if (text(s.additionalContext)) v.context.push(text(s.additionalContext) as string);
  const permission = s.permissionDecision ?? (event === "PreToolUse" ? { approve: "allow", block: "deny" }[String(j.decision)] : undefined);
  v.reason = text(s.permissionDecisionReason) ?? text(j.reason);
  if (permission === "deny") v.block = v.reason ?? "a hook said no";
  else if (permission === "allow" || permission === "ask") v.decision = permission;
  // Gear can't show a changed call for approval, so it doesn't run one.
  if (s.updatedInput !== undefined && !v.block) v.block = "a hook wants to change this call, which Gear doesn't do. Make the call as the hook asks.";
  if (event !== "PreToolUse" && j.decision === "block") v.block = text(j.reason) ?? "a hook asked for more";
  return v;
}

const failedOnce = new Set<string>();

export async function runHooks(event: HookEvent, about: readonly string[], payload: Record<string, unknown>, where: { root: string | null; sessionId: string | null; cwd?: string | null }): Promise<HookVerdict> {
  const total: HookVerdict = { context: [] };
  const s = await loadAgentSettings(where.root).catch(() => null);
  const mine = s?.hooks.filter((h) => h.event === event && matches(h.matcher, about)) ?? [];
  if (!s || !mine.length) return total;
  const mode = usePermissions.getState().mode;
  const stdin = JSON.stringify({
    session_id: where.sessionId ?? "",
    transcript_path: "",
    cwd: where.cwd ?? where.root ?? "",
    permission_mode: { ask: "default", edits: "acceptEdits", auto: "bypassPermissions" }[mode],
    hook_event_name: event,
    ...payload,
  });
  const seen = new Set<string>();
  const verdicts = await Promise.all(
    mine
      .filter((h) => !seen.has(h.command) && seen.add(h.command))
      .map(async (h) => {
        const run = invoke<Output>("hook_run", { command: h.command, shell: h.shell ?? null, cwd: where.root ?? where.cwd ?? null, stdin, env: { CLAUDE_PROJECT_DIR: originOf(where.root) ?? "", GEAR_PROJECT_DIR: where.root ?? "" }, timeoutMs: h.timeoutMs });
        if (h.background) {
          void run.catch(() => {});
          return null;
        }
        const v = await run.then(
          (o) => readVerdict(event, o),
          (e): ReturnType<typeof readVerdict> => ({ context: [], failed: String(e) }),
        );
        if (v.failed && !failedOnce.has(h.command)) {
          failedOnce.add(h.command);
          toast.error(`A ${event} hook failed`, { description: `${h.command.slice(0, 120)}\n${v.failed}` });
        }
        return v;
      }),
  );
  for (const v of verdicts) {
    if (!v) continue;
    total.context.push(...v.context);
    if (v.halt) total.halt ??= v.halt;
    if (v.block) total.block = total.block ? `${total.block}\n${v.block}` : v.block;
    // Asking is stricter than allowing.
    if (v.decision && total.decision !== "ask") total.decision = v.decision;
    total.reason ??= v.reason;
  }
  return total;
}

/** A tool's input with the names Claude Code hooks look for. */
export function hookInput(tool: string, input: Record<string, unknown>): Record<string, unknown> {
  const out = { ...input };
  if (typeof input.path === "string") out.file_path = input.path;
  if (tool === "terminal_send") out.command = input.text ?? "";
  return out;
}
export const hookNames = (tool: string): string[] => [...new Set([claudeName(tool), tool, ...(tool === "run_subagent" ? ["Agent"] : []), ...(tool === "multi_edit" ? ["MultiEdit"] : [])])];
