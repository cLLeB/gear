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
      description: `Spawn an isolated subagent with its own restricted toolset and a fresh message history. Use when you need to delegate a self-contained read-only investigation (large search, code review, security audit) without polluting your own context. The subagent returns a single text summary; pick a 'type' that matches its job. Independent investigations can run at the same time: call this several times in one step.

Types:
${names.map((k) => `- ${k}: ${defs[k].description}`).join("\n")}

Auto-executes (no approval) — subagents are read-only by design.`,
      inputSchema: z.object({
        type: z.enum(names),
        prompt: z.string().describe("Self-contained instruction. The subagent has no memory of prior conversation — include all relevant context."),
        description: z.string().optional().describe("Short label shown in the chat UI for the spawn card."),
      }),
      execute: async ({ type, prompt, description }, options) => {
        const { apiKeys, selectedModelId, patchAgentMeta } = useChatStore.getState();
        try {
          const r = await runSubagent({
            def: defs[type],
            prompt,
            keys: apiKeys,
            modelId: selectedModelId,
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
