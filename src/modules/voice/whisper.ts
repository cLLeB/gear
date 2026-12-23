// Main-thread side of the local Whisper engine: opt-in download, status and
// transcription requests to the worker.

import { create } from "zustand";
import type { WhisperReply, WhisperRequest } from "./whisper.worker";

const CACHE = "gear-whisper-v1";
const INSTALLED_KEY = "gear.voice.whisperInstalled";
/** Runtime plus model, for the button that asks before downloading. */
export const WHISPER_DOWNLOAD_MB = 106;

type Status = "absent" | "downloading" | "ready";

interface WhisperState {
  status: Status;
  /** 0–1 while downloading. */
  progress: number;
  error: string | null;
}

/** Without the Cache API the model would be fetched again every launch. */
export function whisperSupported(): boolean {
  return typeof caches !== "undefined" && typeof Worker !== "undefined" && typeof WebAssembly !== "undefined";
}

function installed(): boolean {
  try {
    return localStorage.getItem(INSTALLED_KEY) === "1";
  } catch {
    return false;
  }
}

export const useWhisper = create<WhisperState>(() => ({ status: installed() ? "ready" : "absent", progress: 0, error: null }));

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void }>();

function failAll(message: string) {
  for (const w of waiting.values()) w.reject(new Error(message));
  waiting.clear();
}

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./whisper.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<WhisperReply>) => {
    const m = e.data;
    if (m.type === "progress") {
      // Against the known total: files announce their size one by one, which
      // would make the bar jump back.
      if (useWhisper.getState().status === "downloading") useWhisper.setState({ progress: Math.min(0.99, m.loaded / (WHISPER_DOWNLOAD_MB * 1e6)) });
      return;
    }
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.type === "done") w?.resolve(m.text);
    else w?.reject(new Error(m.message));
  };
  worker.onerror = (e) => {
    worker?.terminate();
    worker = null;
    failAll(e.message || "The speech engine stopped.");
  };
  return worker;
}

type Ask = WhisperRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;

function ask(m: Ask, transfer: Transferable[] = []): Promise<string> {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    getWorker().postMessage({ ...m, id }, transfer);
  });
}

/** Downloads Whisper. Only ever called from the user's own click. */
export async function installWhisper(): Promise<boolean> {
  if (useWhisper.getState().status === "downloading") return false;
  useWhisper.setState({ status: "downloading", progress: 0, error: null });
  try {
    await ask({ type: "load" });
    localStorage.setItem(INSTALLED_KEY, "1");
    useWhisper.setState({ status: "ready", progress: 1 });
    return true;
  } catch (e) {
    useWhisper.setState({ status: "absent", error: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

/** Deletes the download (or stops one) and frees its memory. */
export async function removeWhisper(): Promise<void> {
  worker?.terminate();
  worker = null;
  failAll("Cancelled.");
  localStorage.removeItem(INSTALLED_KEY);
  await caches.delete(CACHE);
  useWhisper.setState({ status: "absent", progress: 0, error: null });
}

export function transcribeWhisper(samples: Float32Array, language: string): Promise<string> {
  return ask({ type: "transcribe", samples, language }, [samples.buffer]);
}
