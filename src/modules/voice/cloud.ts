// Speech-to-text with the user's OpenAI or Groq key.

import { experimental_transcribe as transcribe } from "ai";
import { useModelCatalog } from "@/modules/ai/catalog/store";
import { proxyFetch } from "@/modules/ai/lib/proxyFetch";
import type { ProviderKeys } from "@/modules/ai/lib/keyring";
import { cloudProvider, pickTranscriber } from "./engines";

export async function transcribeCloud(audio: Blob, keys: ProviderKeys, language: string): Promise<string> {
  const provider = cloudProvider(keys);
  if (!provider) throw new Error("Voice with an API key needs an OpenAI or Groq key.");
  const live = useModelCatalog.getState().cache.available[provider]?.models ?? [];
  const id = pickTranscriber(provider, live);
  const options = { apiKey: keys[provider] as string, fetch: proxyFetch };
  const model =
    provider === "groq"
      ? (await import("@ai-sdk/groq")).createGroq(options).transcription(id)
      : (await import("@ai-sdk/openai")).createOpenAI(options).transcription(id);
  const { text } = await transcribe({
    model,
    audio: new Uint8Array(await audio.arrayBuffer()),
    providerOptions: { [provider]: { language } },
  });
  return text;
}
