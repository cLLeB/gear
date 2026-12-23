import { generateText, stepCountIs, type Tool, type ToolExecutionOptions, type ToolSet } from "ai";
import { getModel, type ModelId, providerNeedsKey } from "../config";
import { buildConfiguredLanguageModel } from "../lib/agent";
import { guardTools } from "../lib/guard";
import { loadAgentSettings, runHooks } from "../lib/hooks";
import { originOf } from "../lib/isolated";
import type { ProviderKeys } from "../lib/keyring";
import { localModelConfig } from "../lib/localConfig";
import { recordUsage } from "../lib/usage";
import { mcpTools } from "../mcp/manager";
import { askApproval } from "../store/approvalStore";
import { resolvePath, type ToolContext } from "../tools/context";
import { buildFsTools } from "../tools/fs";
import { buildSearchTools } from "../tools/search";
import { buildSkillTools } from "../tools/skill";
import { buildWebFetchTool, buildWebSearchTool } from "../tools/web";
import { subagentModel } from "./custom";
import type { SubagentDef } from "./registry";

const MAX_STEPS = 24;
/** Changing things takes more steps than looking. */
const MAX_WORK_STEPS = 80;

/** What only the main agent does: talk to the user, keep the plan, start more agents. */
const NOT_FOR_HELPERS = new Set(["run_subagent", "ask_user", "present_plan", "todo_write", "spawn_coding_agent", "send_to_agent", "read_agent_output", "suggest_command", "remember"]);

type Args = {
  def: SubagentDef;
  prompt: string;
  keys: ProviderKeys;
  modelId: ModelId;
  /** Asked for with this call; the agent file's own model otherwise. */
  model?: string;
  toolContext: ToolContext;
  onStep?: (label: string) => void;
  signal?: AbortSignal;
};

type RunResult = {
  summary: string;
  stepCount: number;
  durationMs: number;
};

let runs = 0;

export const isWorker = (def: SubagentDef) => def.tools.includes("*") || def.tools.some((t) => t === "edit" || t === "write_file" || t === "bash_run");

/** The answer to an approval can't come through the chat here, so the call itself waits for it. */
export function askInside(tools: ToolSet, by: string, sessionId: string | null): ToolSet {
  const out: ToolSet = {};
  for (const [name, t] of Object.entries(tools)) {
    const run = t.execute as ((input: unknown, o: ToolExecutionOptions) => unknown) | undefined;
    const asks = (t as { needsApproval?: boolean | ((input: unknown, o: unknown) => boolean | PromiseLike<boolean>) }).needsApproval;
    if (!run || !asks) {
      out[name] = t;
      continue;
    }
    out[name] = {
      ...t,
      needsApproval: undefined,
      execute: async (input: unknown, o: ToolExecutionOptions) => {
        if (typeof asks === "function" ? await asks(input, o) : asks) {
          const ok = await askApproval({ id: `${by}:${o.toolCallId}`, sessionId, by, tool: name, input: (input ?? {}) as Record<string, unknown> }, o.abortSignal);
          if (!ok) return { error: "The user said no to this. Don't try it another way; go on without it or say what is missing." };
        }
        return run(input, o);
      },
    } as Tool;
  }
  return out;
}

export async function runSubagent({ def, prompt, keys, modelId, model, toolContext, onStep, signal }: Args): Promise<RunResult> {
  const id = subagentModel(model ?? def.model, modelId, (p) => !providerNeedsKey(p) ? p === getModel(modelId).provider : !!keys[p]);
  const provider = getModel(id).provider;
  const root = toolContext.getWorkspaceRoot();
  const sessionId = toolContext.getSessionId();
  const run = ++runs;
  // Its own read cache and shell: what the main agent has read or cd'd to is not in this context.
  const ctx: ToolContext = { ...toolContext, readCache: new Map(), shellId: () => `${sessionId ?? "-"}:helper-${run}` };
  const everything = def.tools.includes("*");
  const { buildTools } = await import("../tools/tools");
  const available = {
    ...(isWorker(def) ? { ...buildTools(ctx), ...buildSkillTools(), ...buildWebFetchTool(toolContext.getSessionId), ...(await mcpTools(originOf(root), provider).catch(() => ({}))) } : { ...buildFsTools(ctx), ...buildSearchTools(ctx), ...(def.tools.includes("web_fetch") ? buildWebFetchTool(toolContext.getSessionId) : {}) }),
    ...(everything || def.tools.includes("web_search") ? await buildWebSearchTool(provider) : {}),
  } as ToolSet;
  const picked: ToolSet = {};
  for (const [name, t] of Object.entries(available)) if (!NOT_FOR_HELPERS.has(name) && (everything || def.tools.some((d) => d === name || (d.startsWith("mcp__") && name.startsWith(d.replace(/\*$/, "")))))) picked[name] = t;
  const settings = await loadAgentSettings(root);
  const guarded = guardTools(picked, settings, {
    root,
    cwd: ctx.getCwd,
    sessionId,
    resolve: (p) => {
      try {
        return resolvePath(p, ctx.getCwd());
      } catch {
        return null;
      }
    },
  });
  const tools = askInside(guarded, def.label, sessionId);
  const maxSteps = isWorker(def) ? MAX_WORK_STEPS : MAX_STEPS;

  const start = Date.now();
  const result = await generateText({
    model: await buildConfiguredLanguageModel(id, keys, localModelConfig()),
    system: `${def.systemPrompt}\n\nWorkspace root: ${root ?? "(none)"}`,
    prompt,
    tools,
    abortSignal: signal,
    stopWhen: stepCountIs(maxSteps),
    // Out of steps without an answer is no use to the caller: the last one only writes.
    prepareStep: ({ stepNumber }) => (stepNumber === maxSteps - 1 ? { toolChoice: "none" } : undefined),
    onStepFinish: (step) => {
      const last = step.toolCalls?.[step.toolCalls.length - 1];
      if (last) onStep?.(`${def.id}: ${last.toolName}`);
    },
  });

  recordUsage(id, { inputTokens: result.totalUsage.inputTokens ?? 0, outputTokens: result.totalUsage.outputTokens ?? 0, cachedInputTokens: result.totalUsage.inputTokenDetails?.cacheReadTokens ?? 0 });
  const h = await runHooks("SubagentStop", [def.id], { agent_type: def.id, last_assistant_message: result.text, stop_hook_active: false }, { root, sessionId, cwd: ctx.getCwd() });
  const notes = [...h.context, ...(h.block ? [`A hook asks for more: ${h.block}`] : [])];
  return { summary: [result.text || "(no output)", ...notes].join("\n\n"), stepCount: result.steps?.length ?? 0, durationMs: Date.now() - start };
}
