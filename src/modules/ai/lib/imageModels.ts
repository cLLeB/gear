// Models that draw pictures. What each connected provider offers is asked, not
// written down here; the newest is used unless the user picks one.

import { create } from "zustand";
import { toast } from "sonner";
import { quickPick } from "@/modules/quick-pick";
import type { ProviderId } from "../config";
import { useChatStore } from "../store/chatStore";
import { proxyFetch } from "./proxyFetch";

export interface ImageModel {
  provider: ProviderId;
  model: string;
  /** Seconds, when the provider says. */
  created?: number;
}
export type Shape = "square" | "landscape" | "portrait";

const KEY = "gear.ai.imageModel";
const saved = (): ImageModel | null => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as ImageModel | null;
    return v && typeof v.provider === "string" && typeof v.model === "string" ? v : null;
  } catch {
    return null;
  }
};
export const useImageModel = create<{ chosen: ImageModel | null }>(() => ({ chosen: saved() }));

const GOOGLE = "https://generativelanguage.googleapis.com/v1beta";
const BASE: Partial<Record<ProviderId, string>> = { openai: "https://api.openai.com/v1", xai: "https://api.x.ai/v1" };
const keyOf = (p: ProviderId) => useChatStore.getState().apiKeys[p] ?? "";

async function json(url: string, init: RequestInit): Promise<any> {
  const res = await proxyFetch(url, init);
  const text = await res.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* an error page */
  }
  if (!res.ok) throw new Error(body?.error?.message ?? (typeof body?.error === "string" ? body.error : `${new URL(url).host} answered HTTP ${res.status}`));
  return body;
}

export function pickImageModels(provider: ProviderId, listed: any[]): ImageModel[] {
  if (provider === "google")
    return listed
      .map((m) => ({ id: String(m.name ?? "").replace(/^models\//, ""), does: (m.supportedGenerationMethods ?? []) as string[] }))
      .filter((m) => (/^imagen/.test(m.id) && m.does.includes("predict")) || (/image/.test(m.id) && m.does.includes("generateContent")))
      .map((m) => ({ provider, model: m.id }));
  return listed.filter((m) => /^(gpt-image|chatgpt-image|dall-e|grok.*(image|imagine))/.test(String(m.id)) && !/video|edit/.test(String(m.id))).map((m) => ({ provider, model: String(m.id), created: Number(m.created) || undefined }));
}

export async function listImageModels(): Promise<ImageModel[]> {
  const found = await Promise.all(
    (["openai", "google", "xai"] as const).map(async (provider) => {
      const key = keyOf(provider);
      if (!key) return [];
      const signal = AbortSignal.timeout(8_000);
      try {
        const body = provider === "google" ? await json(`${GOOGLE}/models?pageSize=1000`, { headers: { "x-goog-api-key": key }, signal }) : await json(`${BASE[provider]}/models`, { headers: { authorization: `Bearer ${key}` }, signal });
        return pickImageModels(provider, body.models ?? body.data ?? []).sort(newest);
      } catch {
        return [];
      }
    }),
  );
  return found.flat();
}

/** Newest first; without a date, by the version in the name, finished ones before previews. */
export function newest(a: ImageModel, b: ImageModel): number {
  if (a.created && b.created && a.created !== b.created) return b.created - a.created;
  const preview = (m: ImageModel) => Number(/preview|exp/.test(m.model));
  const chat = (m: ImageModel) => Number(/^imagen/.test(m.model));
  return chat(a) - chat(b) || preview(a) - preview(b) || b.model.localeCompare(a.model, "en", { numeric: true });
}

export async function imageModel(): Promise<ImageModel | null> {
  const { chosen } = useImageModel.getState();
  if (chosen && keyOf(chosen.provider)) return chosen;
  return (await listImageModels())[0] ?? null;
}

export async function chooseImageModel(): Promise<void> {
  const found = await listImageModels();
  if (!found.length) return void toast.info("No provider that draws pictures is connected", { description: "OpenAI, Google and xAI can. Add a key in Settings → Models." });
  const now = useImageModel.getState().chosen;
  const pick = await quickPick(
    found.map((m) => ({ label: m.model, description: now?.model === m.model ? "in use" : undefined, value: m, group: m.provider })),
    { title: "The model that draws pictures", placeholder: "Pick a model" },
  );
  if (!pick) return;
  localStorage.setItem(KEY, JSON.stringify({ provider: pick.provider, model: pick.model }));
  useImageModel.setState({ chosen: pick });
  toast.success(`Pictures: ${pick.model}`);
}

/** The picture as base64. */
export async function drawPicture(m: ImageModel, prompt: string, shape: Shape, signal?: AbortSignal): Promise<{ data: string; mediaType: string }> {
  const key = keyOf(m.provider);
  const post = (url: string, headers: Record<string, string>, body: unknown) => json(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  const ratio = shape === "square" ? "1:1" : shape === "landscape" ? "16:9" : "9:16";
  if (m.provider === "google") {
    const auth = { "x-goog-api-key": key };
    if (/^imagen/.test(m.model)) {
      const r = await post(`${GOOGLE}/models/${m.model}:predict`, auth, { instances: [{ prompt }], parameters: { sampleCount: 1, aspectRatio: ratio } });
      const p = r.predictions?.[0];
      if (!p?.bytesBase64Encoded) throw new Error("The model returned no picture; it may have refused the description");
      return { data: p.bytesBase64Encoded, mediaType: p.mimeType ?? "image/png" };
    }
    const r = await post(`${GOOGLE}/models/${m.model}:generateContent`, auth, { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: ratio } } });
    const parts = (r.candidates?.[0]?.content?.parts ?? []) as { text?: string; inlineData?: { data: string; mimeType: string } }[];
    const pic = parts.find((p) => p.inlineData)?.inlineData;
    if (!pic) throw new Error(parts.find((p) => p.text)?.text?.slice(0, 300) ?? "The model returned no picture");
    return { data: pic.data, mediaType: pic.mimeType };
  }
  const own = m.provider === "openai" && !/^dall-e/.test(m.model);
  const size = m.provider !== "openai" ? {} : { size: shape === "square" ? "1024x1024" : own ? (shape === "landscape" ? "1536x1024" : "1024x1536") : /3/.test(m.model) ? (shape === "landscape" ? "1792x1024" : "1024x1792") : "1024x1024" };
  // The newer OpenAI models always answer with base64 and refuse to be told so.
  const r = await post(`${BASE[m.provider]}/images/generations`, { authorization: `Bearer ${key}` }, { model: m.model, prompt, n: 1, ...size, ...(own ? {} : { response_format: "b64_json" }) });
  const data = r.data?.[0]?.b64_json as string | undefined;
  if (!data) throw new Error("The model returned no picture");
  return { data, mediaType: typeOf(data) };
}

/** What kind of picture it is, from its first bytes. */
export const typeOf = (b64: string): string => (b64.startsWith("/9j/") ? "image/jpeg" : b64.startsWith("UklGR") ? "image/webp" : "image/png");
export const extensionOf = (type: string): string => (type.includes("jpeg") ? "jpg" : type.includes("webp") ? "webp" : "png");
