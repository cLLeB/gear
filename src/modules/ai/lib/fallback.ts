// Keeps a run going when the chosen model is overloaded or rate limited: a
// short wait and another try, then the closest other model of the same
// provider for that step. Only before anything was streamed, so no output is
// ever repeated.

import { APICallError, type LanguageModel } from "ai";
import { allModels, getModel, type ModelId, type ModelInfo } from "../config";

type Model = Exclude<LanguageModel, string>;

/** Overloaded, rate limited or down. A bad key, quota or request won't get better by asking again. */
export function isOverload(e: unknown): boolean {
  if (!APICallError.isInstance(e)) return false;
  if (/insufficient_quota|billing|credit balance/i.test(`${e.message} ${e.responseBody ?? ""}`)) return false;
  const s = e.statusCode;
  return s === 429 || s === 500 || s === 502 || s === 503 || s === 504 || s === 529;
}

/** The nearest recent model of the same provider, cheaper or equal first. */
export function fallbackFor(id: ModelId, models: readonly ModelInfo[] = allModels()): ModelInfo | null {
  const me = getModel(id);
  if (!me.pricing) return null;
  const cost = (m: ModelInfo) => (m.pricing ? m.pricing.input * 3 + m.pricing.output : Infinity);
  const distance = (m: ModelInfo) => Math.abs(m.capabilities.intelligence - me.capabilities.intelligence) * 10 + (cost(m) > cost(me) ? 100 : 0);
  return models.filter((m) => m.provider === me.provider && m.id !== id && m.featured && m.pricing && m.hint !== "Preview").sort((a, b) => distance(a) - distance(b))[0] ?? null;
}

const WAITS = [1_000, 4_000];

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(new DOMException("Stopped", "AbortError"))), { once: true });
  });

export function withFallback(primary: Model, getFallback: () => Promise<Model | null>, on: { retry?: () => void; fallback?: () => void } = {}, waits = WAITS): Model {
  // Once it has failed over, the rest of the run stays there.
  let using: Model = primary;
  const attempt = async <T,>(call: (m: Model) => PromiseLike<T>, signal?: AbortSignal): Promise<T> => {
    if (using !== primary) return call(using);
    let last: unknown;
    for (let i = 0; i <= waits.length; i++) {
      try {
        return await call(primary);
      } catch (e) {
        if (!isOverload(e)) throw e;
        last = e;
        if (i < waits.length) {
          on.retry?.();
          await sleep(waits[i], signal);
        }
      }
    }
    const other = await getFallback().catch(() => null);
    if (!other) throw last;
    using = other;
    on.fallback?.();
    return call(other);
  };
  return new Proxy(primary, {
    get(target, prop) {
      if (prop === "doStream" || prop === "doGenerate")
        return (options: { abortSignal?: AbortSignal }) => attempt((m) => (m as unknown as Record<string, (o: unknown) => PromiseLike<unknown>>)[prop](options), options?.abortSignal);
      return Reflect.get(target, prop, target);
    },
  });
}

/** The same model with some call options replaced (settings differ between models). */
export function overrideOptions(model: Model, patch: Record<string, unknown>): Model {
  return new Proxy(model, {
    get(target, prop) {
      if (prop === "doStream" || prop === "doGenerate")
        return (options: Record<string, unknown>) => (target as unknown as Record<string, (o: unknown) => unknown>)[prop]({ ...options, ...patch });
      return Reflect.get(target, prop, target);
    },
  });
}
