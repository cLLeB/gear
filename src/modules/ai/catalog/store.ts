// The model catalog Gear runs on. It starts from the bundled snapshot (or the
// last refresh cached on disk), then refreshes from models.dev and from each
// connected provider's own /models list, so new models show up without a
// Gear release and retired ones drop out.

import { create } from "zustand";
import type { ModelInfo, ProviderId } from "../config";
import {
  buildProviderModels,
  intersectWithProvider,
  type CatalogProviders,
  type LiveModel,
  type RawModel,
} from "./normalize";
import snapshot from "./snapshot.json";
import { CATALOG_PROVIDERS } from "./trim";

/** Providers where the user names the model themselves (local servers, gateways). */
export const STRUCTURAL_MODELS: readonly ModelInfo[] = [
  {
    id: "openrouter-custom",
    provider: "openrouter",
    label: "OpenRouter",
    hint: "Configurable",
    description: "Any model on OpenRouter by id.",
    capabilities: { intelligence: 3, speed: 3, cost: 3 },
    featured: true,
  },
  {
    id: "openai-compatible-custom",
    provider: "openai-compatible",
    label: "Custom endpoint",
    hint: "Configurable",
    description: "Any OpenAI-compatible endpoint.",
    capabilities: { intelligence: 3, speed: 3, cost: 3 },
    featured: true,
  },
  {
    id: "lmstudio-local",
    provider: "lmstudio",
    label: "LM Studio",
    hint: "Local",
    description: "Local GGUF models via LM Studio.",
    capabilities: { intelligence: 3, speed: 3, cost: 5 },
    featured: true,
  },
  {
    id: "mlx-local",
    provider: "mlx",
    label: "MLX",
    hint: "Local",
    description: "Apple-silicon models via mlx_lm.server.",
    capabilities: { intelligence: 3, speed: 3, cost: 5 },
    featured: true,
  },
  {
    id: "ollama-local",
    provider: "ollama",
    label: "Ollama",
    hint: "Local",
    description: "Local models via Ollama.",
    capabilities: { intelligence: 3, speed: 3, cost: 5 },
    featured: true,
  },
];

/** Providers listed in the picker from the catalog (OpenRouter is by-id, see above). */
const PICKER_PROVIDERS = CATALOG_PROVIDERS.filter((p) => p !== "openrouter") as ProviderId[];

export interface CatalogCache {
  /** When models.dev was last read (ms). */
  fetchedAt: number;
  catalog: CatalogProviders;
  /** Per provider: the models its /models endpoint lists for the user's key. */
  available: Partial<Record<ProviderId, { fetchedAt: number; models: LiveModel[] }>>;
}

export const CACHE_KEY = "gear.ai.catalog.v1";

function readCache(): CatalogCache | null {
  try {
    const raw = globalThis.localStorage?.getItem(CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as CatalogCache;
    return c && typeof c.fetchedAt === "number" && c.catalog ? c : null;
  } catch {
    return null;
  }
}

export function writeCache(c: CatalogCache): void {
  try {
    globalThis.localStorage?.setItem(CACHE_KEY, JSON.stringify(c));
  } catch {
    /* storage full or unavailable: the snapshot still works */
  }
}

const SNAPSHOT: CatalogCache = {
  fetchedAt: 0,
  catalog: (snapshot as { providers: CatalogProviders }).providers,
  available: {},
};

/** Every model Gear knows, structural entries last. Ids are unique: the first provider listed claims an id. */
export function buildModels(cache: CatalogCache): ModelInfo[] {
  const seen = new Set<string>();
  const out: ModelInfo[] = [];
  for (const p of PICKER_PROVIDERS) {
    const catalog = cache.catalog[p] ?? [];
    const live = cache.available[p]?.models;
    const raw = live ? intersectWithProvider(catalog, live) : catalog;
    for (const m of buildProviderModels(raw, p)) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      out.push(m);
    }
  }
  for (const m of STRUCTURAL_MODELS) out.push(m);
  return out;
}

export type CatalogStatus = "idle" | "loading" | "ok" | "error";

interface CatalogState {
  cache: CatalogCache;
  models: ModelInfo[];
  byId: Map<string, ModelInfo>;
  status: CatalogStatus;
  error: string | null;
  /** Providers whose list came from their own API with the user's key. */
  live: ProviderId[];
}

function stateFor(cache: CatalogCache): Pick<CatalogState, "cache" | "models" | "byId" | "live"> {
  const models = buildModels(cache);
  return {
    cache,
    models,
    byId: new Map(models.map((m) => [m.id, m])),
    live: Object.keys(cache.available) as ProviderId[],
  };
}

export const useModelCatalog = create<CatalogState>(() => ({
  ...stateFor(readCache() ?? SNAPSHOT),
  status: "idle",
  error: null,
}));

// Settings runs in its own window: pick up a refresh made there (or here) live.
globalThis.addEventListener?.("storage", (e: StorageEvent) => {
  if (e.key !== CACHE_KEY) return;
  const c = readCache();
  if (c) useModelCatalog.setState(stateFor(c));
});

export function setCatalog(cache: CatalogCache): void {
  writeCache(cache);
  useModelCatalog.setState(stateFor(cache));
}

export function catalogModels(): readonly ModelInfo[] {
  return useModelCatalog.getState().models;
}

export function catalogModel(id: string): ModelInfo | undefined {
  return useModelCatalog.getState().byId.get(id);
}

/** OpenRouter ids from the catalog, for the OpenRouter model field's suggestions. */
export function openrouterCatalog(): RawModel[] {
  return useModelCatalog.getState().cache.catalog.openrouter ?? SNAPSHOT.catalog.openrouter ?? [];
}

/** For tests. */
export function resetCatalogForTests(cache: CatalogCache = SNAPSHOT): void {
  useModelCatalog.setState({ ...stateFor(cache), status: "idle", error: null });
}
