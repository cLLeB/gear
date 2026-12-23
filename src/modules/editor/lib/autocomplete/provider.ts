import {
  defaultAutocompleteModel,
  LMSTUDIO_DEFAULT_BASE_URL,
  modelSupportsTemperature,
  modelUsesReasoningTokens,
  type AutocompleteProviderId,
} from "@/modules/ai/config";
import { buildLanguageModel } from "@/modules/ai/lib/agent";
import { EMPTY_PROVIDER_KEYS } from "@/modules/ai/lib/keyring";
import { generateText } from "ai";
import {
  buildUserPrompt,
  COMPLETION_SYSTEM_PROMPT,
  type CompletionRequest,
} from "./prompt";

export type CompletionDeps = {
  provider: AutocompleteProviderId;
  modelId: string;
  apiKey: string | null;
  lmstudioBaseURL: string;
  mlxBaseURL?: string;
  ollamaBaseURL?: string;
  openaiCompatibleBaseURL?: string;
};

const MAX_OUTPUT_TOKENS_DEFAULT = 128;
// Reasoning models burn output tokens on internal thought before producing
// any visible content; with a tight cap they finish_reason="length" with
// empty text. The trim step still caps visible output at MAX_LINES.
const MAX_OUTPUT_TOKENS_REASONING = 1024;

export const requestCompletion = async (req: CompletionRequest, deps: CompletionDeps, signal: AbortSignal): Promise<string> =>
  cleanCompletion(await askCompletionModel({ system: COMPLETION_SYSTEM_PROMPT, prompt: buildUserPrompt(req), maxOutputTokens: MAX_OUTPUT_TOKENS_DEFAULT }, deps, signal));

/** One short question to the model picked for completions. */
export async function askCompletionModel(
  ask: { system: string; prompt: string; maxOutputTokens: number },
  deps: CompletionDeps,
  signal: AbortSignal,
): Promise<string> {
  const modelId =
    deps.modelId.trim() || defaultAutocompleteModel(deps.provider);
  if (!modelId) {
    throw new Error(
      `No autocomplete model id set for ${deps.provider}.`,
    );
  }
  const keys = { ...EMPTY_PROVIDER_KEYS, [deps.provider]: deps.apiKey };
  const model = await buildLanguageModel(deps.provider, keys, modelId, {
    lmstudioBaseURL: deps.lmstudioBaseURL || LMSTUDIO_DEFAULT_BASE_URL,
    mlxBaseURL: deps.mlxBaseURL,
    ollamaBaseURL: deps.ollamaBaseURL,
    openaiCompatibleBaseURL: deps.openaiCompatibleBaseURL,
  });

  const isReasoning = modelUsesReasoningTokens(deps.provider, modelId);
  const providerOptions = isReasoning
    ? {
        anthropic: { effort: "low" },
        cerebras: { reasoningEffort: "low" },
        groq: { reasoningEffort: "low" },
        openai: { reasoningEffort: "low" },
        xai: { reasoningEffort: "low" },
      }
    : undefined;

  const { text } = await generateText({
    model,
    system: ask.system,
    prompt: ask.prompt,
    maxOutputTokens: isReasoning
      ? MAX_OUTPUT_TOKENS_REASONING
      : ask.maxOutputTokens,
    maxRetries: 0,
    abortSignal: signal,
    ...(modelSupportsTemperature(deps.provider, modelId)
      ? { temperature: 0.1 }
      : {}),
    ...(providerOptions ? { providerOptions } : {}),
  });

  return text;
}

function cleanCompletion(raw: string): string {
  let t = raw;
  const fence = t.match(/^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```\s*$/);
  if (fence) t = fence[1];
  t = t.replace(/^<\|cursor\|>/, "");
  return t;
}
