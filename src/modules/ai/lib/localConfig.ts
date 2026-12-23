import { usePreferencesStore } from "@/modules/settings/preferences";
import type { LocalProviderConfig } from "./agent";

/** The local and custom servers set in Settings, for building a model outside the chat. */
export function localModelConfig(): LocalProviderConfig {
  const p = usePreferencesStore.getState();
  return {
    lmstudioBaseURL: p.lmstudioBaseURL,
    lmstudioModelId: p.lmstudioModelId,
    mlxBaseURL: p.mlxBaseURL,
    mlxModelId: p.mlxModelId,
    ollamaBaseURL: p.ollamaBaseURL,
    ollamaModelId: p.ollamaModelId,
    openaiCompatibleBaseURL: p.openaiCompatibleBaseURL,
    openaiCompatibleModelId: p.openaiCompatibleModelId,
    openrouterModelId: p.openrouterModelId,
  };
}
