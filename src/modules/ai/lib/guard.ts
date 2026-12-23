// Stands in front of every tool of Gear's agent and its helpers: what is never
// allowed doesn't run, whatever the mode, and the user's hooks have their say
// before and after.

import type { Tool, ToolExecutionOptions, ToolSet } from "ai";
import { hiddenFile, ruleHits, type RuleContext } from "./denyRules";
import { followCall } from "./follow";
import { type AgentSettings, denyRulesFor, hookInput, hookNames, inCopy, runHooks } from "./hooks";

export interface GuardContext {
  root: string | null;
  cwd: () => string | null;
  sessionId: string | null;
  resolve: (path: string) => string | null;
  /** Whether the user is looking at this chat, and so may be shown its files. */
  follow?: () => boolean;
}

interface Decision {
  deny?: string;
  ask?: boolean;
  allow?: boolean;
  context: string[];
}

/** Decisions by call: the check for approval and the run may be minutes apart. */
const decided = new Map<string, Promise<Decision>>();

/** Set by a hook with "continue": false, to end the run after this step. */
const halted = new Map<string, string>();
export function takeHalt(sessionId: string | null): string | undefined {
  const why = halted.get(sessionId ?? "");
  halted.delete(sessionId ?? "");
  return why;
}
export const isHalted = (sessionId: string | null) => halted.has(sessionId ?? "");

export function guardTools(tools: ToolSet, settings: AgentSettings, g: GuardContext): ToolSet {
  const rc: RuleContext = { resolve: g.resolve, home: settings.home };
  const where = () => ({ root: g.root, sessionId: g.sessionId, cwd: g.cwd() });

  const refusal = (name: string, input: Record<string, unknown>) => {
    const rule = denyRulesFor(settings, g.root).find((r) => ruleHits(r, name, input, rc));
    return rule && `The user never allows this here (rule: ${rule.text}). Don't try another way around it.`;
  };
  // Some models count their calls from 0 again each turn, so the id alone could bring up an old decision.
  const keyOf = (name: string, input: Record<string, unknown>, id: string) => JSON.stringify([g.sessionId, id, name, input]);

  const decide = (name: string, input: Record<string, unknown>, id: string): Promise<Decision> => {
    const key = keyOf(name, input, id);
    let d = decided.get(key);
    if (!d) {
      d = (async (): Promise<Decision> => {
        const no = refusal(name, input);
        if (no) return { deny: no, context: [] };
        const h = await runHooks("PreToolUse", hookNames(name), { tool_name: hookNames(name)[0], tool_input: hookInput(name, input), tool_use_id: id }, where());
        if (h.halt) halted.set(g.sessionId ?? "", h.halt);
        if (h.block || h.halt) return { deny: `Blocked by a hook: ${h.block ?? h.halt}`, context: h.context };
        return { ask: h.decision === "ask" || inCopy(settings.ask, settings.root, g.root).some((r) => ruleHits(r, name, input, rc)), allow: h.decision === "allow", context: h.context };
      })();
      decided.set(key, d);
    }
    return d;
  };

  const out: ToolSet = {};
  for (const [name, t] of Object.entries(tools)) {
    // Never allowed at all: the model isn't even told about it.
    if (denyRulesFor(settings, g.root).some((r) => !r.text.includes("(") && ruleHits(r, name, {}, rc))) continue;
    const run = t.execute as ((input: unknown, o: ToolExecutionOptions) => unknown) | undefined;
    if (!run) {
      out[name] = t;
      continue;
    }
    const asks = (t as { needsApproval?: boolean | ((input: unknown, o: unknown) => boolean | PromiseLike<boolean>) }).needsApproval;
    out[name] = {
      ...t,
      needsApproval: async (input: unknown, o: { toolCallId: string }) => {
        const args = (input ?? {}) as Record<string, unknown>;
        // A new call, even if one like it was refused before and never ran.
        decided.delete(keyOf(name, args, o.toolCallId));
        const d = await decide(name, args, o.toolCallId);
        // It won't run, so there is nothing to approve.
        if (d.deny) return false;
        if (d.ask) return true;
        if (d.allow) return false;
        return typeof asks === "function" ? asks(input, o) : (asks ?? false);
      },
      execute: async (input: unknown, o: ToolExecutionOptions) => {
        const args = (input ?? {}) as Record<string, unknown>;
        const d = await decide(name, args, o.toolCallId);
        decided.delete(keyOf(name, args, o.toolCallId));
        // Again: the rule may have been added while this call waited.
        const no = d.deny ?? refusal(name, args);
        if (no) return { error: no };
        let result = await run(input, o);
        if (g.follow?.()) void followCall(name, args, result, g.resolve);
        if ((name === "grep" || name === "glob") && result && typeof result === "object") result = withoutHidden(result as Record<string, unknown>, denyRulesFor(settings, g.root), settings.home);
        const h = await runHooks("PostToolUse", hookNames(name), { tool_name: hookNames(name)[0], tool_input: hookInput(name, args), tool_response: result, tool_use_id: o.toolCallId }, where());
        if (h.halt) halted.set(g.sessionId ?? "", h.halt);
        const notes = [...d.context, ...h.context, ...(h.block ? [`A hook asks for more: ${h.block}`] : [])];
        return notes.length && result && typeof result === "object" ? { ...result, note_from_hooks: notes.join("\n") } : result;
      },
    } as Tool;
  }
  return out;
}

function withoutHidden(result: Record<string, unknown>, rules: ReturnType<typeof denyRulesFor>, home: string): Record<string, unknown> {
  if (!rules.some((r) => /^read\(/i.test(r.text))) return result;
  const out = { ...result };
  for (const [k, v] of Object.entries(out))
    if (Array.isArray(v)) {
      const kept = v.filter((x) => {
        const p = typeof x === "string" ? x : (x as { path?: unknown } | null)?.path;
        return typeof p !== "string" || !hiddenFile(rules, p, home);
      });
      if (kept.length < v.length) out[k] = kept;
    }
  return out;
}
