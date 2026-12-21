// Live refresh of the model catalog: models.dev for what exists (names,
// prices, context sizes), then each connected provider's own /models list for
// what the user's key can actually call.

import type { ProviderId } from "../config";
import { createProxyFetch, proxyFetch } from "../lib/proxyFetch";
import type { LiveModel } from "./normalize";
import { setCatalog, useModelCatalog, type CatalogCache } from "./store";
import { CATALOG_URL, trimCatalog } from "./trim";

const CATALOG_MAX_AGE = 12 * 60 * 60 * 1000;
const PROVIDER_MAX_AGE = 6 * 60 * 60 * 1000;

const day = (unixSeconds: unknown): string | undefined =>
  typeof unixSeconds === "number" && unixSeconds > 0
    ? new Date(unixSeconds * 1000).toISOString().slice(0, 10)
    : undefined;

type Lister = (key: string, fetchImpl: typeof fetch) => Promise<LiveModel[]>;

async function getJson(fetchImpl: typeof fetch, url: string, headers: Record<string, string>): Promise<any> {
  const res = await fetchImpl(url, { headers });
  if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
  return res.json();
}

/** OpenAI-style `GET /models` → `{ data: [{ id, created }] }`. */
const openAiStyle =
  (base: string, extra?: (m: any) => Partial<LiveModel> | null): Lister =>
  async (key, f) => {
    const body = await getJson(f, `${base}/models`, { authorization: `Bearer ${key}` });
    const out: LiveModel[] = [];
    for (const m of body?.data ?? []) {
      if (typeof m?.id !== "string") continue;
      const more = extra ? extra(m) : {};
      if (more === null) continue;
      out.push({ id: m.id, created: day(m.created), ...more });
    }
    return out;
  };

export const PROVIDER_LISTERS: Partial<Record<ProviderId, Lister>> = {
  openai: openAiStyle("https://api.openai.com/v1"),
  xai: openAiStyle("https://api.x.ai/v1"),
  deepseek: openAiStyle("https://api.deepseek.com"),
  cerebras: openAiStyle("https://api.cerebras.ai/v1"),
  groq: openAiStyle("https://api.groq.com/openai/v1", (m) =>
    m.active === false ? null : { context: m.context_window },
  ),
  mistral: openAiStyle("https://api.mistral.ai/v1", (m) =>
    m.capabilities?.completion_chat === false || m.deprecation ? null : { name: m.name ?? undefined, context: m.max_context_length },
  ),
  anthropic: async (key, f) => {
    const body = await getJson(f, "https://api.anthropic.com/v1/models?limit=1000", {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
    });
    return (body?.data ?? []).map((m: any) => ({
      id: m.id,
      name: m.display_name,
      context: m.max_input_tokens,
      created: typeof m.created_at === "string" ? m.created_at.slice(0, 10) : undefined,
    }));
  },
  google: async (key, f) => {
    const body = await getJson(f, "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", {
      "x-goog-api-key": key,
    });
    return (body?.models ?? [])
      .filter((m: any) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
      .map((m: any) => ({
        id: String(m.name).replace(/^models\//, ""),
        name: m.displayName,
        context: m.inputTokenLimit,
      }));
  },
};

let inflight: Promise<void> | null = null;

export interface RefreshOptions {
  /** Ignore cache ages and re-read everything. */
  force?: boolean;
  /** Current API keys; providers without one use the public catalog. */
  keys: Partial<Record<ProviderId, string | null>>;
}

/** Refreshes what is stale. Never throws: on failure the previous data stays. */
export function refreshCatalog(opts: RefreshOptions): Promise<void> {
  if (inflight) return inflight;
  inflight = run(opts).finally(() => {
    inflight = null;
  });
  return inflight;
}

async function run({ force = false, keys }: RefreshOptions): Promise<void> {
  const now = Date.now();
  const prev = useModelCatalog.getState().cache;
  const next: CatalogCache = { ...prev, available: { ...prev.available } };
  const errors: string[] = [];
  useModelCatalog.setState({ status: "loading", error: null });

  if (force || now - prev.fetchedAt > CATALOG_MAX_AGE) {
    try {
      const res = await fetch(CATALOG_URL);
      if (!res.ok) throw new Error(`models.dev: HTTP ${res.status}`);
      next.catalog = trimCatalog(await res.json());
      next.fetchedAt = now;
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }

  await Promise.all(
    (Object.keys(PROVIDER_LISTERS) as ProviderId[]).map(async (p) => {
      const key = keys[p];
      if (!key) {
        delete next.available[p];
        return;
      }
      const have = next.available[p];
      if (!force && have && now - have.fetchedAt < PROVIDER_MAX_AGE) return;
      try {
        const models = await PROVIDER_LISTERS[p]!(key, proxyFetch);
        if (models.length) next.available[p] = { fetchedAt: now, models };
      } catch (e) {
        errors.push(`${p}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }),
  );

  setCatalog(next);
  useModelCatalog.setState({ status: errors.length ? "error" : "ok", error: errors.join("; ") || null });
}

const localFetch = createProxyFetch({ allowPrivateNetwork: true });

/**
 * Models a local or custom OpenAI-compatible server is serving right now
 * (LM Studio, Ollama, MLX, vLLM, …), for the model-id field's choices.
 */
export async function listServerModels(baseURL: string, key?: string | null): Promise<string[]> {
  const base = baseURL.trim().replace(/\/+$/, "");
  if (!base) return [];
  const headers: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
  const body = await getJson(localFetch, `${base}/models`, headers);
  const ids: string[] = (body?.data ?? body?.models ?? [])
    .map((m: any) => (typeof m === "string" ? m : (m?.id ?? m?.name)))
    .filter((x: unknown): x is string => typeof x === "string" && x.length > 0);
  return [...new Set(ids)].sort();
}
