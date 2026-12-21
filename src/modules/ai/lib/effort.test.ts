import { describe, expect, it } from "vitest";
import type { ModelInfo } from "../config";
import { effortProviderOptions, resolveEffort, supportsEffort } from "./effort";

const model = (p: Partial<ModelInfo>): ModelInfo => ({
  id: "m",
  provider: "anthropic",
  label: "M",
  hint: "",
  description: "",
  capabilities: { intelligence: 3, speed: 3, cost: 3 },
  ...p,
});

describe("reasoning effort", () => {
  it("maps each level to the closest value the model offers", () => {
    const m = model({ efforts: ["low", "medium", "high", "xhigh", "max"] });
    expect(resolveEffort("max", m)).toBe("max");
    const openai = model({ provider: "openai", efforts: ["none", "low", "medium", "high", "xhigh", "max"] });
    // The OpenAI SDK has no "max": the closest it takes is used.
    expect(resolveEffort("max", openai)).toBe("xhigh");
    const twoLevels = model({ provider: "google", efforts: ["minimal", "high"] });
    expect(resolveEffort("low", twoLevels)).toBe("minimal");
    expect(resolveEffort("medium", twoLevels)).toBe("high");
    expect(resolveEffort("auto", m)).toBeNull();
  });

  it("builds each provider's options", () => {
    expect(effortProviderOptions("high", model({ efforts: ["low", "high"] }))).toEqual({ anthropic: { effort: "high" } });
    expect(effortProviderOptions("low", model({ provider: "openai", efforts: ["low", "high"] }))).toEqual({ openai: { reasoningEffort: "low" } });
    expect(effortProviderOptions("high", model({ provider: "google", efforts: ["low", "high"] }))).toEqual({
      google: { thinkingConfig: { thinkingLevel: "high", includeThoughts: true } },
    });
    expect(effortProviderOptions("max", model({ provider: "deepseek", efforts: ["low", "high", "max"] }))).toEqual({ deepseek: { reasoningEffort: "max" } });
  });

  it("falls back to a thinking budget for budget-only models", () => {
    const haiku = model({ thinkingBudget: [1024] });
    expect(effortProviderOptions("medium", haiku)).toEqual({ anthropic: { thinking: { type: "enabled", budgetTokens: 16_000 } } });
    const flash = model({ provider: "google", thinkingBudget: [0, 24_576] });
    expect(effortProviderOptions("max", flash)).toEqual({ google: { thinkingConfig: { thinkingBudget: 24_576, includeThoughts: true } } });
  });

  it("leaves models without reasoning settings alone", () => {
    const plain = model({ provider: "ollama" });
    expect(supportsEffort(plain)).toBe(false);
    expect(effortProviderOptions("high", plain)).toBeUndefined();
    expect(effortProviderOptions("auto", model({ efforts: ["low"] }))).toBeUndefined();
  });
});
