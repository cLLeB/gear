// The quick, cheap model of the same provider, for small jobs beside the chat:
// its title, a suggested reply, a recap. Local servers have only the one that is loaded.

import { allModels, getModel, KEYLESS_PROVIDERS, type ModelId, type ModelInfo, pickModel } from "../config";

const cost = (m: ModelInfo) => (m.pricing ? m.pricing.input * 3 + m.pricing.output : Infinity);

export function smallModelFor(id: ModelId, models: readonly ModelInfo[] = allModels()): ModelInfo {
  const me = getModel(id);
  if (!me.pricing) return me;
  const small = pickModel(me.provider, "fast", models);
  return small && cost(small) < cost(me) ? small : me;
}

/** Runs on this computer or a server of the user's: extra requests take its time from the chat. */
export const isLocalModel = (id: ModelId) => KEYLESS_PROVIDERS.includes(getModel(id).provider);
