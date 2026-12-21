// Reasoning effort: one control (Auto / Low / Medium / High / Max) mapped to
// whatever the selected model accepts, per the catalog's reasoning options and
// the values each provider SDK takes.

import type { ModelInfo, ProviderId } from "../config";

export const EFFORT_LEVELS = ["auto", "low", "medium", "high", "max"] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

/** Values each provider SDK accepts in its providerOptions (null = any string). */
const SDK_VALUES: Partial<Record<ProviderId, readonly string[] | null>> = {
  openai: ["none", "minimal", "low", "medium", "high", "xhigh"],
  anthropic: ["low", "medium", "high", "xhigh", "max"],
  google: ["minimal", "low", "medium", "high"],
  xai: ["low", "high"],
  groq: ["none", "default", "low", "medium", "high"],
  deepseek: null,
  mistral: null,
  cerebras: null,
  openrouter: null,
};

const PREFERENCE: Record<Exclude<EffortLevel, "auto">, string[]> = {
  low: ["low", "minimal", "medium"],
  medium: ["medium", "high", "low"],
  high: ["high", "xhigh", "medium"],
  max: ["max", "xhigh", "high"],
};

const BUDGET: Record<Exclude<EffortLevel, "auto">, number> = { low: 4_000, medium: 16_000, high: 32_000, max: 64_000 };

/** The model's own value for a level, or null when it has no effort setting. */
export function resolveEffort(level: EffortLevel, model: ModelInfo): string | null {
  if (level === "auto") return null;
  const sdk = SDK_VALUES[model.provider];
  if (sdk === undefined) return null;
  const offered = model.efforts?.length ? model.efforts : null;
  if (!offered) return null;
  const usable = sdk === null ? offered : offered.filter((v) => sdk.includes(v));
  return PREFERENCE[level].find((v) => usable.includes(v)) ?? null;
}

/** Thinking-token budget for models set by budget instead of effort. */
export function resolveBudget(level: EffortLevel, model: ModelInfo): number | null {
  if (level === "auto" || !model.thinkingBudget?.length) return null;
  const [min, max] = model.thinkingBudget;
  return Math.max(min ?? 0, Math.min(max ?? Infinity, BUDGET[level]));
}

/** Whether the effort control means anything for this model. */
export function supportsEffort(model: ModelInfo): boolean {
  return EFFORT_LEVELS.some((l) => l !== "auto" && (resolveEffort(l, model) !== null || resolveBudget(l, model) !== null));
}

type ProviderOptions = Record<string, Record<string, unknown>>;

/** providerOptions for streamText/generateText, or undefined to leave the provider's default. */
export function effortProviderOptions(level: EffortLevel, model: ModelInfo): ProviderOptions | undefined {
  const effort = resolveEffort(level, model);
  const budget = effort ? null : resolveBudget(level, model);
  if (!effort && budget == null) return undefined;
  switch (model.provider) {
    case "anthropic":
      return { anthropic: effort ? { effort } : { thinking: { type: "enabled", budgetTokens: budget } } };
    case "openai":
      return effort ? { openai: { reasoningEffort: effort } } : undefined;
    case "google":
      return { google: { thinkingConfig: effort ? { thinkingLevel: effort, includeThoughts: true } : { thinkingBudget: budget, includeThoughts: true } } };
    case "xai":
    case "groq":
    case "cerebras":
    case "deepseek":
    case "mistral":
    case "openrouter":
      return effort ? { [model.provider]: { reasoningEffort: effort } } : undefined;
    default:
      return undefined;
  }
}
