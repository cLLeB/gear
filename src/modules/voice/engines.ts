// Voice input engines. The user picks one; nothing is downloaded or sent
// anywhere until they do.
//
//  system   the computer's own dictation (Windows, macOS): no key, no download
//  cloud    OpenAI or Groq speech-to-text, with a key saved in Gear
//  whisper  Whisper running inside Gear, after an opt-in download

import { invoke } from "@tauri-apps/api/core";
import { IS_MAC, IS_WINDOWS } from "@/lib/platform";
import type { ProviderKeys } from "@/modules/ai/lib/keyring";

export type VoiceEngine = "system" | "cloud" | "whisper";
/** "" until the user has chosen. */
export type VoiceEnginePref = VoiceEngine | "";

export interface SystemVoice {
  available: boolean;
  languages: string[];
  default_language: string | null;
}

export const SYSTEM_NAME = IS_MAC ? "macOS dictation" : "Windows dictation";

export interface WebSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: WebSpeechEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
export interface WebSpeechEvent {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

export function webSpeech(): (new () => WebSpeechRecognition) | null {
  const w = globalThis as { webkitSpeechRecognition?: new () => WebSpeechRecognition };
  return w.webkitSpeechRecognition ?? null;
}

let systemInfo: Promise<SystemVoice> | null = null;

/** The computer's built-in dictation, if it has one. */
export function systemVoice(): Promise<SystemVoice> {
  systemInfo ??= (async () => {
    if (IS_WINDOWS) return invoke<SystemVoice>("voice_system_info");
    // WebKit passes this to the macOS recogniser. (WebView2 has the
    // constructor too, but no service behind it.)
    const available = IS_MAC && webSpeech() !== null;
    return { available, languages: [], default_language: null };
  })().catch(() => ({ available: false, languages: [], default_language: null }));
  return systemInfo;
}

export type CloudProvider = "groq" | "openai";

/** Groq first: same Whisper family, much faster and cheaper. */
export function cloudProvider(keys: ProviderKeys): CloudProvider | null {
  return keys.groq ? "groq" : keys.openai ? "openai" : null;
}

/** The provider's speech model, from the live list its API returned for this key. */
export function pickTranscriber(provider: CloudProvider, live: { id: string; created?: string }[]): string {
  const usable = live
    .filter((m) => /whisper|transcribe/.test(m.id) && !/diarize|realtime|distil|-en$/.test(m.id))
    .sort((a, b) => (b.created ?? "").localeCompare(a.created ?? "") || a.id.length - b.id.length);
  if (provider === "groq") return (usable.find((m) => /turbo/.test(m.id)) ?? usable[0])?.id ?? "whisper-large-v3-turbo";
  return (usable.find((m) => /transcribe/.test(m.id)) ?? usable[0])?.id ?? "whisper-1";
}

/** What the user reads when an engine reports a problem, and the settings page that fixes it. */
export function explainVoiceError(code: string): { message: string; settings?: "privacy" | "microphone" | "language" | "sound" } {
  switch (code) {
    case "privacy":
    case "service-not-allowed":
      return {
        message: IS_MAC
          ? "macOS isn't letting Gear use speech recognition. Allow it, then try again."
          : "Windows' online speech recognition is off. Turn it on, then try again.",
        settings: "privacy",
      };
    case "microphone":
    case "not-allowed":
    case "NotAllowedError":
      return { message: "Gear can't use the microphone. Allow it for desktop apps, then try again.", settings: "microphone" };
    case "audio-capture":
    case "NotFoundError":
      return { message: "No microphone found. Plug one in or choose it in the system's sound settings." };
    case "language":
    case "language-not-supported":
      return { message: "This computer can't take dictation in that language.", settings: IS_WINDOWS ? "language" : undefined };
    case "network":
      return { message: "The speech service couldn't be reached. Check your connection." };
    case "audio":
      return { message: "The audio was too unclear to recognise." };
    case "nothing-heard":
      return {
        message: "Windows dictation didn't catch any words. Check that the right microphone is chosen and loud enough, or pick another voice engine.",
        settings: "sound",
      };
    case "canceled":
      return { message: "Windows stopped listening before you finished. Try again." };
    default:
      return { message: code || "Voice input failed." };
  }
}

const COMMON_LANGUAGES = ["en", "fr", "es", "de", "it", "pt", "nl", "pl", "ru", "uk", "tr", "ar", "hi", "zh", "ja", "ko", "id", "vi", "sw", "yo", "ha"];

/** Languages offered for an engine: the system's own list, else Whisper's most spoken. */
export function languagesFor(engine: VoiceEngine, system: SystemVoice | null): string[] {
  if (engine === "system" && system?.languages.length) return system.languages;
  return COMMON_LANGUAGES;
}

export function languageName(tag: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/**
 * The language to listen for. "" follows the computer; a tag the engine lacks
 * falls back to the same language elsewhere (en → en-GB), then to its default.
 */
export function resolveLanguage(pref: string, engine: VoiceEngine, system: SystemVoice | null, locale = navigator.language): string {
  const base = (t: string) => t.split("-")[0].toLowerCase();
  if (engine !== "system") return base(pref || locale || "en");
  const list = system?.languages ?? [];
  if (!list.length) return pref || locale || "en-US";
  const want = pref || system?.default_language || locale;
  return list.find((l) => l === want) ?? list.find((l) => base(l) === base(want)) ?? system?.default_language ?? list[0];
}

/** Adds dictated words after what is already typed. */
export function appendSpeech(text: string, spoken: string): string {
  const s = spoken.trim();
  if (!s) return text;
  return !text || /\s$/.test(text) ? text + s : `${text} ${s}`;
}
