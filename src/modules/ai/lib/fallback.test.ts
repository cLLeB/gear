import { APICallError } from "ai";
import { describe, expect, it, vi } from "vitest";
import type { ModelInfo } from "../config";
import { fallbackFor, isOverload, withFallback } from "./fallback";

const err = (statusCode: number, responseBody = "") => new APICallError({ message: "x", url: "u", requestBodyValues: {}, statusCode, responseBody });
const model = (doStream: () => Promise<unknown>) => ({ specificationVersion: "v3", provider: "p", modelId: "m", doStream }) as never;

describe("withFallback", () => {
  it("waits, retries, then stays on the other model", async () => {
    const primary = vi.fn(async () => Promise.reject(err(529)));
    const other = vi.fn(async () => "from other");
    const on = { retry: vi.fn(), fallback: vi.fn() };
    const m = withFallback(model(primary), async () => model(other), on, [0, 0]) as unknown as { doStream: (o: unknown) => Promise<unknown>; modelId: string };
    expect(await m.doStream({})).toBe("from other");
    expect(await m.doStream({})).toBe("from other");
    expect(primary).toHaveBeenCalledTimes(3);
    expect(on.retry).toHaveBeenCalledTimes(2);
    expect(on.fallback).toHaveBeenCalledTimes(1);
    expect(m.modelId).toBe("m");
  });
  it("recovers without switching when a retry works", async () => {
    let n = 0;
    const m = withFallback(model(async () => (n++ ? "ok" : Promise.reject(err(503)))), async () => null, {}, [0]) as unknown as { doStream: (o: unknown) => Promise<unknown> };
    expect(await m.doStream({})).toBe("ok");
  });
  it("reports other errors at once", async () => {
    const primary = vi.fn(async () => Promise.reject(err(401)));
    const m = withFallback(model(primary), async () => model(async () => "no"), {}, [0]) as unknown as { doStream: (o: unknown) => Promise<unknown> };
    await expect(m.doStream({})).rejects.toMatchObject({ statusCode: 401 });
    expect(primary).toHaveBeenCalledTimes(1);
  });
  it("doesn't treat an empty balance as a busy server", () => {
    expect(isOverload(err(429, "rate_limit_error"))).toBe(true);
    expect(isOverload(err(429, "insufficient_quota"))).toBe(false);
    expect(isOverload(new Error("x"))).toBe(false);
  });
});

it("falls back to a similar model that doesn't cost more", async () => {
  const { resetCatalogForTests } = await import("../catalog/store");
  resetCatalogForTests({ fetchedAt: 1, available: {}, catalog: { anthropic: [
    { id: "c-top", name: "C Fable", release: "2026-12-01", tools: true, reasoning: true, cost: [10, 50] },
    { id: "c-mid", name: "C Mid", release: "2026-11-01", tools: true, reasoning: true, cost: [2, 10] },
    { id: "c-mid-old", name: "C Mid old", release: "2026-06-01", tools: true, reasoning: true, cost: [2, 10] },
    { id: "c-small", name: "C Small", release: "2026-10-01", tools: true, cost: [0.1, 0.5] },
  ] } });
  expect(fallbackFor("c-top")?.id).toBe("c-mid");
  expect(fallbackFor("c-mid")?.id).toBe("c-mid-old");
  expect(fallbackFor("ollama-local")).toBeNull();
  expect(fallbackFor("c-mid", [] as ModelInfo[])).toBeNull();
});
