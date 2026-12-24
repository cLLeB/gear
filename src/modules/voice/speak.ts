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

/** Voices on this computer; some systems list them only a moment after the first ask. */
export function listVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!canSpeak()) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener("voiceschanged", done, { once: true });
    setTimeout(done, 1500);
  });
}

/** The voice the user picked, else one that speaks their language. */
function chosenVoice(): SpeechSynthesisVoice | undefined {
  const { speechVoice, voiceLanguage } = usePreferencesStore.getState();
  const all = speechSynthesis.getVoices();
  const base = voiceLanguage.split("-")[0].toLowerCase();
  return (speechVoice ? all.find((v) => v.voiceURI === speechVoice) : undefined) ?? (base ? all.find((v) => v.lang.toLowerCase().startsWith(base)) : undefined);
}

/** Pieces handed to the engine and not finished yet, and when that last changed. */
let waiting = 0;
let moved = 0;
/** Bumped when speech is stopped, so late events of stopped pieces don't count. */
let run = 0;

function utter(part: string, onDone?: () => void): void {
  const mine = run;
  const u = new SpeechSynthesisUtterance(part);
  const voice = chosenVoice();
  if (voice) u.voice = voice;
  u.rate = usePreferencesStore.getState().speechRate;
  waiting++;
  moved = Date.now();
  let over = false;
  const end = () => {
    if (over || mine !== run) return;
    over = true;
    waiting--;
    moved = Date.now();
    onDone?.();
  };
  u.onend = end;
  u.onerror = end;
  speechSynthesis.speak(u);
}

/** Adds text to what is being read. */
export function sayMore(markdown: string): void {
  if (canSpeak()) for (const p of chunks(toSpeech(markdown))) utter(p);
}

/** Lets the user hear the voice and speed they just picked. */
export function trySpeech(): void {
  stopSpeaking();
  sayMore("This is how replies will sound.");
}

/** Whether anything is still being read, or about to be. */
export function isSpeaking(): boolean {
  if (!waiting) return false;
  // An engine that dropped a piece without saying so would keep us waiting forever.
  return speechSynthesis.speaking || speechSynthesis.pending || Date.now() - moved < 1500;
}

export function stopSpeaking(): void {
  run++;
  waiting = 0;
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
  useSpeech.setState({ speaking: id });
  parts.forEach((p, i) => utter(p, i === parts.length - 1 ? () => useSpeech.setState({ speaking: null }) : undefined));
}
