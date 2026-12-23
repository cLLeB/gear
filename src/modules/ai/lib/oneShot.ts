// One-shot completions with the user's selected model, for small AI helpers
// outside the chat (command suggestions, explanations). Mirrors how the
// commit-message generator builds its model, without React hooks.

import type { LanguageModelUsage } from "ai";
import { smallModelFor } from "./smallModel";
import { getModel, type ModelId, modelSupportsTemperature, providerNeedsKey } from "@/modules/ai/config";
import { useAcpStore } from "@/modules/ai/acp/store";
import { localModelConfig } from "@/modules/ai/lib/localConfig";
import { recordUsage } from "@/modules/ai/lib/usage";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { usePreferencesStore } from "@/modules/settings/preferences";

/** Why AI can't be used right now, or null when a model is configured. */
export function oneShotUnavailableReason(): string | null {
  // An agent on the user's subscription needs no key; it reports sign-in problems itself.
  if (useAcpStore.getState().engine !== "gear") return null;
  const chat = useChatStore.getState();
  const prefs = usePreferencesStore.getState();
  const model = getModel(chat.selectedModelId);
  if (providerNeedsKey(model.provider) && !chat.apiKeys[model.provider]) return "Connect an AI provider in Settings → Models";
  const missing =
    (model.id === "lmstudio-local" && !prefs.lmstudioModelId.trim()) ||
    (model.id === "mlx-local" && !prefs.mlxModelId.trim()) ||
    (model.id === "ollama-local" && !prefs.ollamaModelId.trim()) ||
    (model.id === "openai-compatible-custom" && (!prefs.openaiCompatibleBaseURL.trim() || !prefs.openaiCompatibleModelId.trim())) ||
    (model.id === "openrouter-custom" && !prefs.openrouterModelId.trim());
  return missing ? "Pick a model for the selected local/custom provider in Settings → Models" : null;
}

interface SmallJob {
  system: string;
  prompt: string;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

async function smallJob(modelId: ModelId, job: SmallJob) {
  const [{ buildConfiguredLanguageModel }, { effortProviderOptions }] = await Promise.all([import("./agent"), import("./effort")]);
  const info = getModel(modelId);
  const model = await buildConfiguredLanguageModel(modelId, useChatStore.getState().apiKeys, localModelConfig());
  // Thinking counts as output, so there has to be room for some.
  return { model, system: job.system, prompt: job.prompt, maxOutputTokens: job.maxOutputTokens ?? 2_000, abortSignal: job.signal, providerOptions: effortProviderOptions("low", info) as never };
}
const count = (modelId: ModelId, u: LanguageModelUsage) => recordUsage(modelId, { inputTokens: u.inputTokens ?? 0, outputTokens: u.outputTokens ?? 0, cachedInputTokens: u.inputTokenDetails?.cacheReadTokens ?? 0 });

/** A small job for the quick, cheap model of the same provider. */
export async function askSmall(modelId: ModelId, job: SmallJob): Promise<string> {
  const small = smallModelFor(modelId).id;
  const { generateText } = await import("ai");
  const r = await generateText(await smallJob(small, job));
  count(small, r.totalUsage);
  return r.text;
}

/** The answer of this very model, piece by piece. */
export async function* streamSmall(modelId: ModelId, job: SmallJob): AsyncGenerator<string> {
  const { streamText } = await import("ai");
  let failed: unknown;
  const r = streamText({ ...(await smallJob(modelId, job)), onError: ({ error }) => void (failed = error) });
  yield* r.textStream;
  if (failed) throw failed;
  count(modelId, await r.totalUsage);
}

export async function generateOneShot(options: {
  system: string;
  prompt: string;
  maxOutputTokens?: number;
  temperature?: number;
}): Promise<string> {
  const engine = useAcpStore.getState().engine;
  if (engine !== "gear") {
    const { acpOneShot } = await import("../acp/store");
    return acpOneShot(engine, options.system, options.prompt);
  }
  const [{ buildConfiguredLanguageModel }, { generateText }] = await Promise.all([import("./agent"), import("ai")]);
  const chat = useChatStore.getState();
  const modelId = chat.selectedModelId;
  const model = await buildConfiguredLanguageModel(modelId, chat.apiKeys, localModelConfig());
  const supportsTemperature = modelSupportsTemperature(getModel(modelId).provider, modelId);
  const result = await generateText({
    model,
    system: options.system,
    prompt: options.prompt,
    maxOutputTokens: options.maxOutputTokens ?? 400,
    ...(supportsTemperature && options.temperature !== undefined ? { temperature: options.temperature } : {}),
  });
  recordUsage(modelId, { inputTokens: result.totalUsage.inputTokens ?? 0, outputTokens: result.totalUsage.outputTokens ?? 0, cachedInputTokens: result.totalUsage.inputTokenDetails?.cacheReadTokens ?? 0 });
  return result.text;
}
