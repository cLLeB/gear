// Reads replies aloud with the voices already on the computer.

import { create } from "zustand";
import { usePreferencesStore } from "@/modules/settings/preferences";

export const useSpeech = create<{ speaking: string | null }>(() => ({ speaking: null }));

export const canSpeak = () => typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";

/** What is worth hearing: code, tables, links and markup are left out or named. */
export function toSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, "\n(code)\n")
    .replace(/^\s*\|.*\|\s*$/gm, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/(?:www\.)?([^\s/)]+)\S*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+(.*)$/gm, "$1.")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|~~|\*)(\S(?:.*?\S)?)\1/g, "$2")
    .replace(/(\(code\)\s*)+/g, "(code) ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Short pieces: some engines stop silently partway through a long one. */
export function chunks(text: string, max = 220): string[] {
  const out: string[] = [];
  let cur = "";
  for (const s of text.match(/[^.!?\n]+[.!?]*\s*|\n/g) ?? []) {
    if (cur && cur.length + s.length > max) {
      out.push(cur.trim());
      cur = "";
    }
    cur += s;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

export function stopSpeaking(): void {
  if (canSpeak()) speechSynthesis.cancel();
  useSpeech.setState({ speaking: null });
}

/** Starts reading, or stops when this text is already being read. */
export function toggleSpeech(id: string, markdown: string): void {
  if (!canSpeak()) return;
  const was = useSpeech.getState().speaking;
  stopSpeaking();
  if (was === id) return;
  const parts = chunks(toSpeech(markdown));
  if (!parts.length) return;
  const lang = usePreferencesStore.getState().voiceLanguage;
  const voice = lang ? speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang.split("-")[0].toLowerCase())) : undefined;
  useSpeech.setState({ speaking: id });
  parts.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p);
    if (voice) u.voice = voice;
    if (i === parts.length - 1) u.onend = () => useSpeech.getState().speaking === id && useSpeech.setState({ speaking: null });
    u.onerror = () => useSpeech.getState().speaking === id && useSpeech.setState({ speaking: null });
    speechSynthesis.speak(u);
  });
}
