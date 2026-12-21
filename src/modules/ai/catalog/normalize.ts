// Turns catalog entries (models.dev, a provider's own /models list) into the
// ModelInfo rows Gear's pickers, pricing and context meter read. Everything
// shown about a model (name, blurb, price, context, speed/cost scores) is
// derived from that data, never typed by hand.

import type { CapabilityScore, ModelInfo, ModelTag, ProviderId } from "../config";

/** One model as stored in the snapshot / cache. See scripts/update-catalogs.mjs. */
export interface RawModel {
  id: string;
  name: string;
  description?: string;
  family?: string;
  /** Release date, YYYY-MM-DD. */
  release?: string;
  status?: string;
  reasoning?: boolean;
  tools?: boolean;
  temperature?: boolean;
  vision?: boolean;
  context?: number;
  output?: number;
  /** USD per million tokens: [input, output, cacheRead?]. */
  cost?: number[];
  /** Reasoning effort levels the model accepts, e.g. ["low", "medium", "high"]. */
  effort?: string[];
  /** Thinking-token budget range: [min, max?]. */
  budget?: number[];
}

export type CatalogProviders = Partial<Record<ProviderId, RawModel[]>>;

/** How many of a provider's newest models the picker lists before "search for more". */
export const FEATURED_PER_PROVIDER = 8;

/** Not chat models, or specialised variants nobody picks for coding. */
const NOT_CHAT =
  /(^|[^a-z])(healthcare|guard|safeguard|embed(ding)?s?|tts|whisper|image|imagine|video|audio|live|translate|realtime|transcribe|moderation|search|ocr|rerank|orpheus|voxtral|computer-use|dall-e|davinci|babbage|sora|aqa|gemma-embed)([^a-z]|$)/;

export function isChatModel(m: RawModel): boolean {
  if (m.status === "deprecated" || m.status === "alpha") return false;
  if (m.tools === false) return false;
  // Too small a window to hold a coding conversation.
  if (m.context && m.context < 16_000) return false;
  return !NOT_CHAT.test(`${m.id} ${m.name}`.toLowerCase());
}

const sameCost = (a: RawModel, b: RawModel) =>
  (a.cost ?? []).join() === (b.cost ?? []).join();

/** Drops duplicates: dated snapshots of an alias, "-latest" aliases of a named model. */
export function dedupe(models: RawModel[]): RawModel[] {
  const byName = new Map<string, RawModel>();
  for (const m of models) {
    const key = m.name.replace(/\s*\((latest|preview)\)\s*$/i, "").trim().toLowerCase();
    const prev = byName.get(key);
    if (!prev || m.id.length < prev.id.length) byName.set(key, m);
  }
  const kept = [...byName.values()];
  return kept.filter(
    (m) =>
      !/-latest$/.test(m.id) ||
      !kept.some((o) => o !== m && !/-latest$/.test(o.id) && o.release === m.release && sameCost(o, m)),
  );
}

/** Blended $ per million tokens (3 parts input to 1 part output, typical of chat). */
export function blendedPrice(cost: number[] | undefined): number | null {
  if (!cost || cost.length < 2) return null;
  return (3 * cost[0] + cost[1]) / 4;
}

const clamp = (n: number): CapabilityScore => Math.max(1, Math.min(5, Math.round(n))) as CapabilityScore;

const FAST_WORDS = /(nano|lite|flash|haiku|mini|small|fast|luna|instant|turbo|\b\d{1,2}b\b)/;
const HEAVY_WORDS = /(opus|fable|\bpro\b|large|astra|ultra|heavy|\bmax\b)/;

export function scores(m: RawModel, provider: ProviderId) {
  const price = blendedPrice(m.cost);
  const text = `${m.id} ${m.name}`.toLowerCase();
  const cost = price == null ? 3 : price <= 0.3 ? 5 : price <= 1 ? 4 : price <= 3 ? 3 : price <= 8 ? 2 : 1;
  let speed = FAST_WORDS.test(text) ? (cost >= 4 ? 5 : 4) : HEAVY_WORDS.test(text) ? 2 : 3;
  if (provider === "cerebras" || provider === "groq") speed = 5;
  let intelligence = price == null ? 3 : price >= 5 ? 5 : price >= 1.5 ? 4 : 3;
  if (m.reasoning && intelligence < 5 && (price ?? 0) >= 1) intelligence += 1;
  if (HEAVY_WORDS.test(text)) intelligence = Math.max(intelligence, 4);
  return { intelligence: clamp(intelligence), speed: clamp(speed), cost: clamp(cost) };
}

function hintFor(m: RawModel, s: ReturnType<typeof scores>): string {
  if (m.status === "beta") return "Preview";
  if (s.speed === 5 && s.cost === 5) return "Fastest";
  if (s.intelligence === 5 && s.cost <= 2) return "Frontier";
  if (s.speed >= 4 && s.cost >= 4) return "Fast";
  if (s.cost >= 4) return "Cheap";
  return "Balanced";
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(n % 1_000_000 ? 2 : 0)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

const fmtUsd = (n: number) => `$${n < 1 ? +n.toFixed(3) : +n.toFixed(2)}`;

/** "1M context · $3 / $15 per M · Sep 2026" from the catalog's own numbers. */
export function factsLine(m: RawModel): string {
  const parts: string[] = [];
  if (m.context) parts.push(`${formatTokens(m.context)} context`);
  if (m.cost && m.cost.length >= 2) parts.push(`${fmtUsd(m.cost[0])} / ${fmtUsd(m.cost[1])} per M`);
  if (m.release) {
    const d = new Date(`${m.release}T00:00:00Z`);
    if (!Number.isNaN(d.getTime()))
      parts.push(d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }));
  }
  return parts.join(" · ");
}

const CODING = /(code|codex|codestral|coder|devstral)/;

export function toModelInfo(m: RawModel, provider: ProviderId): ModelInfo {
  const s = scores(m, provider);
  const tags: ModelTag[] = [];
  if (m.vision) tags.push("vision");
  if (m.reasoning) tags.push("reasoning");
  if (m.tools !== false) tags.push("tools");
  if (CODING.test(`${m.id} ${m.family ?? ""}`.toLowerCase()) || (m.tools && s.intelligence >= 4)) tags.push("coding");
  const facts = factsLine(m);
  return {
    id: m.id,
    provider,
    label: m.name.replace(/\s*\(latest\)\s*$/i, ""),
    hint: hintFor(m, s),
    description: m.description || facts || m.id,
    facts,
    capabilities: s,
    tags,
    supportsTemperature: m.temperature === false ? false : undefined,
    contextLimit: m.context,
    pricing: m.cost && m.cost.length >= 2 ? { input: m.cost[0], output: m.cost[1], cacheRead: m.cost[2] } : undefined,
    release: m.release,
    efforts: m.effort,
    thinkingBudget: m.budget,
  };
}

/** A provider's chat models, newest first, featured ones flagged. */
export function buildProviderModels(raw: RawModel[], provider: ProviderId): ModelInfo[] {
  const list = dedupe(raw.filter(isChatModel)).sort(
    (a, b) => (b.release ?? "").localeCompare(a.release ?? "") || a.id.localeCompare(b.id),
  );
  return list.map((m, i) => ({ ...toModelInfo(m, provider), featured: i < FEATURED_PER_PROVIDER }));
}

/**
 * Narrows a catalog list to what a key can actually use, given the ids the
 * provider's own /models endpoint returned. Ids the catalog doesn't know yet
 * (brand-new releases) are kept with what the provider told us.
 */
export interface LiveModel {
  id: string;
  name?: string;
  context?: number;
  /** YYYY-MM-DD, when the provider says. */
  created?: string;
}

export function intersectWithProvider(catalog: RawModel[], live: LiveModel[]): RawModel[] {
  const known = new Map(catalog.map((m) => [m.id, m]));
  const out: RawModel[] = [];
  for (const l of live) {
    const hit = known.get(l.id) ?? known.get(l.id.replace(/^models\//, ""));
    if (hit) out.push(hit);
    else
      out.push({
        id: l.id.replace(/^models\//, ""),
        name: l.name || l.id,
        context: l.context,
        release: l.created,
        tools: true,
      });
  }
  return out;
}
