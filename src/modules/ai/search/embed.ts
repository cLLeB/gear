// Turns text into vectors, for finding things by meaning. Off until the user
// picks who does it: a provider they have a key for, or a server on their own
// computer. What each one offers is asked, not written down here.

import { create } from "zustand";
import { LMSTUDIO_DEFAULT_BASE_URL, OLLAMA_DEFAULT_BASE_URL, type ProviderId } from "../config";
import { localModelConfig } from "../lib/localConfig";
import { createProxyFetch, proxyFetch } from "../lib/proxyFetch";
import { useChatStore } from "../store/chatStore";

export interface Embedder {
  provider: ProviderId;
  model: string;
}

const KEY = "gear.ai.embedder";
function read(): Embedder | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Embedder | null;
    return v && typeof v.provider === "string" && typeof v.model === "string" ? v : null;
  } catch {
    return null;
  }
}
export const useEmbedder = create<{ chosen: Embedder | null }>(() => ({ chosen: read() }));
export function chooseEmbedder(chosen: Embedder | null): void {
  if (chosen) localStorage.setItem(KEY, JSON.stringify(chosen));
  else localStorage.removeItem(KEY);
  useEmbedder.setState({ chosen });
}

const local = createProxyFetch({ allowPrivateNetwork: true });
const LOCAL: ReadonlySet<ProviderId> = new Set(["ollama", "lmstudio", "openai-compatible"]);
export const staysHere = (e: Embedder) => LOCAL.has(e.provider) && (e.provider !== "openai-compatible" || /\/\/(localhost|127\.|\[::1\])/.test(baseOf(e.provider) ?? ""));

/** Where a provider takes OpenAI-style embedding requests; null when it has none. */
function baseOf(p: ProviderId): string | null {
  const servers = localModelConfig();
  const base =
    p === "openai" ? "https://api.openai.com/v1"
    : p === "mistral" ? "https://api.mistral.ai/v1"
    : p === "openrouter" ? "https://openrouter.ai/api/v1"
    : p === "ollama" ? servers.ollamaBaseURL || OLLAMA_DEFAULT_BASE_URL
    : p === "lmstudio" ? servers.lmstudioBaseURL || LMSTUDIO_DEFAULT_BASE_URL
    : p === "openai-compatible" ? servers.openaiCompatibleBaseURL
    : null;
  return base?.trim().replace(/\/+$/, "") || null;
}

const keyOf = (p: ProviderId) => useChatStore.getState().apiKeys[p] ?? "";
const GOOGLE = "https://generativelanguage.googleapis.com/v1beta";

async function json(f: typeof fetch, url: string, init: RequestInit): Promise<any> {
  const res = await f(url, init);
  if (!res.ok) throw Object.assign(new Error(`${new URL(url).host} answered HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`), { status: res.status });
  return res.json();
}

/** Every embedding model the user could use right now. */
export async function listEmbedders(): Promise<Embedder[]> {
  const askable: ProviderId[] = ["ollama", "lmstudio", "openai-compatible", "openai", "google", "mistral", "openrouter"];
  const found = await Promise.all(
    askable.map(async (provider): Promise<Embedder[]> => {
      const key = keyOf(provider);
      if (!LOCAL.has(provider) && !key) return [];
      try {
        const signal = AbortSignal.timeout(6_000);
        if (provider === "google") {
          const body = await json(proxyFetch, `${GOOGLE}/models?pageSize=1000`, { headers: { "x-goog-api-key": key }, signal });
          return (body.models ?? []).filter((m: any) => m.supportedGenerationMethods?.includes("embedContent")).map((m: any) => ({ provider, model: String(m.name).replace(/^models\//, "") }));
        }
        const base = baseOf(provider);
        if (!base) return [];
        const headers: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
        // OpenRouter lists these apart from its chat models.
        const body = await json(LOCAL.has(provider) ? local : proxyFetch, `${base}/${provider === "openrouter" ? "embeddings/" : ""}models`, { headers, signal });
        const ids = ((body.data ?? []) as { id?: unknown }[]).map((m) => String(m.id ?? ""));
        return ids.filter((id) => provider === "openrouter" || /embed|bge-|(^|[/-])(e5|gte|minilm)/i.test(id)).map((model) => ({ provider, model }));
      } catch {
        return [];
      }
    }),
  );
  return found.flat();
}

/** Vectors of length one, so that a dot product compares them. */
export function unit(v: readonly number[]): Float32Array {
  const out = Float32Array.from(v);
  let sum = 0;
  for (const x of out) sum += x * x;
  const n = Math.sqrt(sum) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= n;
  return out;
}

const BATCH = 64;

async function batch(e: Embedder, texts: readonly string[], asking: boolean, signal?: AbortSignal): Promise<number[][]> {
  const key = keyOf(e.provider);
  if (e.provider === "google") {
    const body = await json(proxyFetch, `${GOOGLE}/models/${e.model}:batchEmbedContents`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ requests: texts.map((text) => ({ model: `models/${e.model}`, content: { parts: [{ text }] }, taskType: asking ? "CODE_RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT", outputDimensionality: 768 })) }),
      signal,
    });
    return body.embeddings.map((x: any) => x.values);
  }
  const base = baseOf(e.provider);
  if (!base) throw new Error("That server isn't set up any more");
  const body = await json(LOCAL.has(e.provider) ? local : proxyFetch, `${base}/embeddings`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ model: e.model, input: texts, ...(e.provider === "openai" && /-3-/.test(e.model) ? { dimensions: 768 } : {}) }),
    signal,
  });
  return [...body.data].sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0)).map((x: any) => x.embedding);
}

export async function embed(e: Embedder, texts: readonly string[], opts: { asking?: boolean; signal?: AbortSignal; onDone?: (n: number) => void } = {}): Promise<Float32Array[]> {
  const out: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const part = texts.slice(i, i + BATCH);
    for (let tries = 0; ; tries++) {
      try {
        const vectors = await batch(e, part, opts.asking === true, opts.signal);
        if (vectors.length !== part.length) throw new Error("It answered with the wrong number of vectors");
        out.push(...vectors.map(unit));
        break;
      } catch (err) {
        const status = (err as { status?: number }).status ?? 0;
        if (tries >= 4 || opts.signal?.aborted || !(status === 429 || status >= 500)) throw err;
        await new Promise((r) => setTimeout(r, 1_000 * 2 ** tries));
      }
    }
    opts.onDone?.(out.length);
  }
  return out;
}
