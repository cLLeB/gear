// Pictures that tools return. The chat keeps an id, not the picture, so saved
// chats stay small; the last few pictures are kept while Gear runs.

import type { ProviderId } from "../config";

const kept = new Map<string, { data: string; mediaType: string }>();
const KEEP = 8;
let seq = 0;

export function keepPicture(data: string, mediaType = "image/jpeg"): string {
  const id = `shot-${Date.now().toString(36)}-${++seq}`;
  kept.set(id, { data, mediaType });
  // Map keeps insertion order: drop the oldest.
  for (const old of kept.keys()) {
    if (kept.size <= KEEP) break;
    kept.delete(old);
  }
  return id;
}

export const pictureOf = (id: string) => kept.get(id) ?? null;
export const pictureUrl = (id: string): string | null => {
  const p = kept.get(id);
  return p ? `data:${p.mediaType};base64,${p.data}` : null;
};

/** Providers whose API takes pictures in a tool's answer. */
const SEES = new Set<ProviderId>(["anthropic", "openai", "google"]);
export const seesToolPictures = (p: ProviderId) => SEES.has(p);
