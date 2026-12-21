import { describe, expect, it } from "vitest";
import { buildProviderModels, dedupe, factsLine, intersectWithProvider, isChatModel, type RawModel } from "./normalize";
import { trimCatalog } from "./trim";

describe("isChatModel", () => {
  it.each(["gpt-6-luna-healthcare", "whisper-large-v3", "text-embedding-3-large", "dall-e-3", "grok-imagine-image", "meta-llama/llama-prompt-guard-2-86m"])(
    "drops %s",
    (id) => expect(isChatModel({ id, name: id, tools: true })).toBe(false),
  );
  it("drops deprecated models and keeps chat ones", () => {
    expect(isChatModel({ id: "a", name: "A", status: "deprecated" })).toBe(false);
    expect(isChatModel({ id: "gpt-6-sol", name: "GPT-6 Sol", tools: true })).toBe(true);
  });
});

describe("dedupe", () => {
  it("keeps the alias over its dated snapshot", () => {
    const out = dedupe([
      { id: "claude-haiku-4-5-20251001", name: "Claude Haiku 4.5" },
      { id: "claude-haiku-4-5", name: "Claude Haiku 4.5 (latest)" },
    ]);
    expect(out.map((m) => m.id)).toEqual(["claude-haiku-4-5"]);
  });
  it("drops a -latest alias that duplicates a named model", () => {
    const named: RawModel = { id: "mistral-large-4", name: "Mistral Large 4", release: "2026-10-05", cost: [0.7, 2.1] };
    const alias: RawModel = { ...named, id: "mistral-large-latest", name: "Mistral Large (latest)" };
    expect(dedupe([named, alias]).map((m) => m.id)).toEqual(["mistral-large-4"]);
  });
});

describe("buildProviderModels", () => {
  it("sorts newest first and features only the newest", () => {
    const raw: RawModel[] = Array.from({ length: 10 }, (_, i) => ({
      id: `m-${i}`,
      name: `M ${i}`,
      tools: true,
      release: `2026-0${i}-01`.replace("-00-", "-10-"),
    }));
    const out = buildProviderModels(raw, "openai");
    expect(out[0].release! >= out[1].release!).toBe(true);
    expect(out.filter((m) => m.featured)).toHaveLength(8);
  });
  it("derives speed and cost from price, not from a hand-written table", () => {
    const [cheap] = buildProviderModels([{ id: "x-nano", name: "X nano", tools: true, cost: [0.05, 0.2] }], "openai");
    const [dear] = buildProviderModels([{ id: "x-ultra", name: "X Ultra", tools: true, reasoning: true, cost: [15, 75] }], "openai");
    expect(cheap.capabilities.cost).toBe(5);
    expect(cheap.capabilities.speed).toBe(5);
    expect(dear.capabilities.cost).toBe(1);
    expect(dear.capabilities.intelligence).toBe(5);
  });
});

describe("intersectWithProvider", () => {
  it("keeps what the key can use and adds brand-new ids", () => {
    const catalog: RawModel[] = [
      { id: "a", name: "A", cost: [1, 2] },
      { id: "b", name: "B" },
    ];
    const out = intersectWithProvider(catalog, [{ id: "a" }, { id: "models/new-1", name: "New 1", context: 9000 }]);
    expect(out.map((m) => m.id)).toEqual(["a", "new-1"]);
    expect(out[0].cost).toEqual([1, 2]);
    expect(out[1]).toMatchObject({ name: "New 1", context: 9000 });
  });
});

describe("factsLine", () => {
  it("formats context, price and release", () => {
    expect(factsLine({ id: "x", name: "X", context: 1_000_000, cost: [3, 15], release: "2026-09-28" })).toBe(
      "1M context · $3 / $15 per M · Sep 2026",
    );
  });
});

describe("trimCatalog", () => {
  it("keeps text models with the fields Gear reads", () => {
    const out = trimCatalog({
      anthropic: {
        models: {
          a: { id: "a", name: "A", release_date: "2026-01-01", tool_call: true, temperature: false, attachment: true, limit: { context: 5, output: 2 }, cost: { input: 1, output: 2, cache_read: 0.1 }, modalities: { output: ["text"] } },
          v: { id: "v", name: "V", modalities: { output: ["video"] } },
        },
      },
    });
    expect(out.anthropic).toEqual([
      { id: "a", name: "A", release: "2026-01-01", tools: true, temperature: false, vision: true, context: 5, output: 2, cost: [1, 2, 0.1] },
    ]);
  });
});
