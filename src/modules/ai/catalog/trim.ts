// Shrinks the models.dev catalog to the fields Gear uses. Shared by the app
// (live refresh) and scripts/update-catalogs.mjs (offline snapshot), so it
// must stay plain, erasable TypeScript with no path-alias imports.

import type { RawModel } from "./normalize.ts";

export const CATALOG_URL = "https://models.dev/api.json";

/** Providers whose catalogs Gear keeps, in the order ids are claimed when two serve the same id. */
export const CATALOG_PROVIDERS = [
  "openai",
  "anthropic",
  "google",
  "xai",
  "deepseek",
  "mistral",
  "cerebras",
  "groq",
  "openrouter",
] as const;

interface ApiModel {
  id: string;
  name?: string;
  description?: string;
  family?: string;
  release_date?: string;
  status?: string;
  reasoning?: boolean;
  tool_call?: boolean;
  temperature?: boolean;
  attachment?: boolean;
  modalities?: { input?: string[]; output?: string[] };
  limit?: { context?: number; output?: number };
  cost?: { input?: number; output?: number; cache_read?: number };
  reasoning_options?: { type: string; values?: string[]; min?: number; max?: number }[];
}

type Api = Record<string, { models?: Record<string, ApiModel> } | undefined>;

export function trimModel(m: ApiModel): RawModel {
  const out: RawModel = { id: m.id, name: m.name || m.id };
  if (m.description) out.description = m.description;
  if (m.family) out.family = m.family;
  if (m.release_date) out.release = m.release_date;
  if (m.status) out.status = m.status;
  if (m.reasoning) out.reasoning = true;
  if (m.tool_call) out.tools = true;
  if (m.temperature === false) out.temperature = false;
  if (m.attachment || (m.modalities?.input ?? []).includes("image")) out.vision = true;
  if (m.limit?.context) out.context = m.limit.context;
  if (m.limit?.output) out.output = m.limit.output;
  for (const o of m.reasoning_options ?? []) {
    if (o.type === "effort" && o.values?.length) out.effort = o.values;
    if (o.type === "budget_tokens") out.budget = [o.min ?? 1024, ...(o.max ? [o.max] : [])];
  }
  if (m.cost && typeof m.cost.input === "number") {
    out.cost = [m.cost.input, m.cost.output ?? 0];
    if (typeof m.cost.cache_read === "number") out.cost.push(m.cost.cache_read);
  }
  return out;
}

/** Chat models only (text out), newest first. */
export function trimCatalog(api: Api): Record<string, RawModel[]> {
  const providers: Record<string, RawModel[]> = {};
  for (const p of CATALOG_PROVIDERS) {
    providers[p] = Object.values(api[p]?.models ?? {})
      .filter((m) => (m.modalities?.output ?? ["text"]).includes("text"))
      .map(trimModel)
      .sort((a, b) => (b.release ?? "").localeCompare(a.release ?? "") || a.id.localeCompare(b.id));
  }
  return providers;
}
