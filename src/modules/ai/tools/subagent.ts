import { tool } from "ai";
import { z } from "zod";
import { customSubagent } from "../agents/custom";
import { type SubagentDef, SUBAGENTS } from "../agents/registry";
import { runSubagent } from "../agents/runSubagent";
import { useLibrary } from "../custom/library";
import { useChatStore } from "../store/chatStore";
import type { ToolContext } from "./context";

/** Built-in subagents and the user's own; theirs win on a name clash. */
export function availableSubagents(): Record<string, SubagentDef> {
  return { ...SUBAGENTS, ...Object.fromEntries(useLibrary.getState().agents.map((a) => [a.name, customSubagent(a)])) };
}

export function buildSubagentTools(ctx: ToolContext) {
  const defs = availableSubagents();
  const names = Object.keys(defs) as [string, ...string[]];
  return {
    run_subagent: tool({
      description: `Spawn an isolated subagent with its own restricted toolset and a fresh message history. Use it to delegate a self-contained investigation (large search, code review, security audit) or, with 'worker', a self-contained piece of the work, without filling your own context. The subagent returns a single text summary; pick a 'type' that matches its job. Independent tasks can run at the same time: call this several times in one step, and never give two workers the same files.

Types:
${names.map((k) => `- ${k}: ${defs[k].description}`).join("\n")}

Starting one needs no approval; what it does asks the user like your own calls.`,
      inputSchema: z.object({
        type: z.enum(names),
        prompt: z.string().describe("Self-contained instruction. The subagent has no memory of prior conversation — include all relevant context."),
        model: z.string().optional().describe("A cheaper or stronger model by name, e.g. 'haiku' for simple searches. Default: the agent's own, else yours."),
        description: z.string().optional().describe("Short label shown in the chat UI for the spawn card."),
      }),
      execute: async ({ type, prompt, model, description }, options) => {
        const { apiKeys, selectedModelId, patchAgentMeta } = useChatStore.getState();
        try {
          const r = await runSubagent({
            def: defs[type],
            prompt,
            keys: apiKeys,
            modelId: selectedModelId,
            model,
            toolContext: ctx,
            onStep: (label) => patchAgentMeta({ step: label }),
            signal: options?.abortSignal,
          });
          return { type, description, summary: r.summary, stepCount: r.stepCount, durationMs: r.durationMs };
        } catch (e) {
          return { error: String(e), type };
        }
      },
    }),
  } as const;
}
