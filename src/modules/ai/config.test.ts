import { beforeEach, describe, expect, it } from "vitest";
import { resetCatalogForTests, type CatalogCache } from "./catalog/store";
import {
  allModels,
  defaultAutocompleteModel,
  estimateCost,
  getModel,
  getModelContextLimit,
  getModelPricing,
  modelSupportsTemperature,
  modelUsesReasoningTokens,
  pickModel,
  selectSystemPrompt,
  SYSTEM_PROMPT,
  SYSTEM_PROMPT_LITE,
} from "./config";

// A small, fixed catalog so the tests don't depend on today's model lineup.
const CATALOG: CatalogCache = {
  fetchedAt: 1,
  available: {},
  catalog: {
    anthropic: [
      { id: "claude-big-9", name: "Claude Big 9", release: "2026-11-01", reasoning: true, tools: true, temperature: false, vision: true, context: 1_000_000, cost: [8, 40, 0.8] },
      { id: "claude-mid-9", name: "Claude Mid 9", release: "2026-10-01", reasoning: true, tools: true, vision: true, context: 1_000_000, cost: [2, 10, 0.2] },
      { id: "claude-small-9", name: "Claude Small 9", release: "2026-09-01", tools: true, context: 200_000, cost: [0.1, 0.5, 0.01] },
      { id: "claude-old-1", name: "Claude Old 1", release: "2024-01-01", status: "deprecated", tools: true, cost: [3, 15] },
    ],
    openai: [{ id: "gpt-9-mini", name: "GPT-9 mini", release: "2026-12-01", tools: true, context: 400_000, cost: [0.2, 1] }],
  },
};

beforeEach(() => resetCatalogForTests(CATALOG));

describe("model catalog", () => {
  it("lists catalog chat models and the local/custom entries, not deprecated ones", () => {
    const ids = allModels().map((m) => m.id);
    expect(ids).toEqual(expect.arrayContaining(["claude-big-9", "claude-mid-9", "claude-small-9", "gpt-9-mini", "ollama-local"]));
    expect(ids).not.toContain("claude-old-1");
  });

  it("reads context and price from the catalog", () => {
    expect(getModelContextLimit("claude-small-9")).toBe(200_000);
    expect(getModelPricing("claude-mid-9")).toEqual({ input: 2, output: 10, cacheRead: 0.2 });
    expect(estimateCost("claude-mid-9", { inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 0 })).toBe(2);
  });

  it("resolves ids the catalog no longer lists instead of throwing", () => {
    const m = getModel("claude-retired-2");
    expect(m.provider).toBe("anthropic");
    expect(m.label).toBe("claude-retired-2");
    expect(getModelContextLimit("claude-retired-2")).toBe(128_000);
    expect(estimateCost("claude-retired-2", { inputTokens: 5, outputTokens: 5, cachedInputTokens: 0 })).toBeNull();
  });

  it("picks defaults by role, not by name", () => {
    expect(pickModel("anthropic", "balanced")?.id).toBe("claude-mid-9");
    expect(defaultAutocompleteModel("anthropic")).toBe("claude-small-9");
    expect(defaultAutocompleteModel("ollama")).toBe("");
  });

  it("follows the catalog's temperature flag", () => {
    expect(modelSupportsTemperature("anthropic", "claude-big-9")).toBe(false);
    expect(modelSupportsTemperature("anthropic", "claude-mid-9")).toBe(true);
    expect(modelSupportsTemperature("openai-compatible", "custom-model")).toBe(true);
  });

  it("gives reasoning models a reasoning budget", () => {
    expect(modelUsesReasoningTokens("anthropic", "claude-mid-9")).toBe(true);
    expect(modelUsesReasoningTokens("anthropic", "claude-small-9")).toBe(false);
    expect(modelUsesReasoningTokens("groq", "openai/gpt-oss-20b")).toBe(true);
  });

  it("gives small fast models the short system prompt", () => {
    expect(selectSystemPrompt("claude-small-9")).toBe(SYSTEM_PROMPT_LITE);
    expect(selectSystemPrompt("claude-big-9")).toBe(SYSTEM_PROMPT);
  });
});

describe("bundled snapshot", () => {
  it("has current models for every catalog provider", () => {
    resetCatalogForTests();
    for (const p of ["openai", "anthropic", "google", "xai", "deepseek", "mistral"] as const) {
      expect(allModels().filter((m) => m.provider === p && m.featured).length).toBeGreaterThan(0);
    }
  });
});
