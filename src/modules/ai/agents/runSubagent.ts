import { generateText, stepCountIs, type ToolSet } from "ai";
import { getModel, type ModelId } from "../config";
import { buildConfiguredLanguageModel } from "../lib/agent";
import type { ProviderKeys } from "../lib/keyring";
import { localModelConfig } from "../lib/localConfig";
import type { ToolContext } from "../tools/context";
import { buildFsTools } from "../tools/fs";
import { buildSearchTools } from "../tools/search";
import { buildWebSearchTool } from "../tools/web";
import { recordUsage } from "../lib/usage";
import { subagentModel } from "./custom";
import type { SubagentDef } from "./registry";

const SUBAGENT_MAX_STEPS = 24;

type Args = {
  def: SubagentDef;
  prompt: string;
  keys: ProviderKeys;
  modelId: ModelId;
  toolContext: ToolContext;
  onStep?: (label: string) => void;
  signal?: AbortSignal;
};

type RunResult = {
  summary: string;
  stepCount: number;
  durationMs: number;
};

export async function runSubagent({ def, prompt, keys, modelId, toolContext, onStep, signal }: Args): Promise<RunResult> {
  const id = subagentModel(def.model, modelId);
  const available = {
    // Its own read cache: what the main agent has read is not in this context.
    ...buildFsTools({ ...toolContext, readCache: new Map() }),
    ...buildSearchTools(toolContext),
    ...(def.tools.includes("web_search") ? await buildWebSearchTool(getModel(id).provider) : {}),
  } as ToolSet;
  const tools: ToolSet = {};
  for (const t of def.tools) if (available[t]) tools[t] = available[t];

  const start = Date.now();
  const result = await generateText({
    model: await buildConfiguredLanguageModel(id, keys, localModelConfig()),
    system: `${def.systemPrompt}\n\nWorkspace root: ${toolContext.getWorkspaceRoot() ?? "(none)"}`,
    prompt,
    tools,
    abortSignal: signal,
    stopWhen: stepCountIs(SUBAGENT_MAX_STEPS),
    // Out of steps without an answer is no use to the caller: the last one only writes.
    prepareStep: ({ stepNumber }) => (stepNumber === SUBAGENT_MAX_STEPS - 1 ? { toolChoice: "none" } : undefined),
    onStepFinish: (step) => {
      const last = step.toolCalls?.[step.toolCalls.length - 1];
      if (last) onStep?.(`${def.id}: ${last.toolName}`);
    },
  });

  recordUsage(id, { inputTokens: result.totalUsage.inputTokens ?? 0, outputTokens: result.totalUsage.outputTokens ?? 0, cachedInputTokens: result.totalUsage.inputTokenDetails?.cacheReadTokens ?? 0 });
  return { summary: result.text || "(no output)", stepCount: result.steps?.length ?? 0, durationMs: Date.now() - start };
}
