// Whisper, off the main thread. Loads nothing until told to: the runtime (a
// WebAssembly file) and the model are downloaded only once the user opts in,
// then kept in the webview's cache and used offline.

import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";

const MODEL = "onnx-community/whisper-base";
/** Pinned, so everyone runs the files this was tested with. */
const REVISION = "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c";
const RUNTIME_FILE = "ort-wasm-simd-threaded.asyncify.wasm";
/** sha256 of RUNTIME_FILE in the onnxruntime-web version package.json resolves to. */
const RUNTIME_SHA256 = "49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082";
const CACHE = "gear-whisper-v1";

export type WhisperRequest =
  | { id: number; type: "load" }
  | { id: number; type: "transcribe"; samples: Float32Array; language: string };
export type WhisperReply =
  | { id: number; type: "progress"; loaded: number }
  | { id: number; type: "done"; text: string }
  | { id: number; type: "error"; message: string };

const post = (m: WhisperReply) => (self as unknown as Worker).postMessage(m);

type Report = (file: string, loaded: number) => void;

async function sha256(data: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The runtime, from the cache or the CDN; refused unless it is the exact file expected. */
async function loadRuntime(report: Report): Promise<ArrayBuffer> {
  const url = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${env.backends.onnx.versions!.web}/dist/${RUNTIME_FILE}`;
  const cache = await caches.open(CACHE);
  const hit = await cache.match(url);
  if (hit) return hit.arrayBuffer();
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Downloading the speech engine failed (HTTP ${res.status}).`);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    report(RUNTIME_FILE, loaded);
  }
  const data = await new Blob(parts).arrayBuffer();
  if ((await sha256(data)) !== RUNTIME_SHA256) throw new Error("The downloaded speech engine isn't the expected file, so it was not used.");
  await cache.put(url, new Response(data, { headers: { "content-type": "application/wasm" } }));
  return data;
}

let ready: Promise<AutomaticSpeechRecognitionPipeline> | null = null;

async function load(report: Report): Promise<AutomaticSpeechRecognitionPipeline> {
  env.allowLocalModels = false;
  env.useBrowserCache = false;
  env.useCustomCache = true;
  const cache = await caches.open(CACHE);
  env.customCache = cache;
  // The library looks up one file on the "main" branch whatever revision it is
  // given. Keep every request on the pinned one, and answer from the download
  // when it's there, so nothing goes online after the first time.
  env.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input).replace(`${MODEL}/resolve/main/`, `${MODEL}/resolve/${REVISION}/`);
    return (await cache.match(url)) ?? fetch(url, init);
  };
  env.useWasmCache = false;
  const wasm = env.backends.onnx.wasm!;
  // Non-empty, so the library doesn't load its own script from a CDN.
  wasm.wasmPaths = { wasm: RUNTIME_FILE };
  wasm.numThreads = 1;
  wasm.wasmBinary = await loadRuntime(report);
  return pipeline("automatic-speech-recognition", MODEL, {
    revision: REVISION,
    device: "wasm",
    dtype: "q8",
    progress_callback: (p) => {
      if (p.status === "progress") report(p.file, p.loaded);
    },
  });
}

function ensure(id: number) {
  ready ??= (() => {
    const files = new Map<string, number>();
    return load((file, loaded) => {
      files.set(file, loaded);
      let sum = 0;
      for (const n of files.values()) sum += n;
      post({ id, type: "progress", loaded: sum });
    });
  })().catch((e) => {
    ready = null; // a failed download can be retried
    throw e;
  });
  return ready;
}

self.addEventListener("message", async (e: MessageEvent<WhisperRequest>) => {
  const m = e.data;
  try {
    const asr = await ensure(m.id);
    if (m.type === "load") return post({ id: m.id, type: "done", text: "" });
    const out = await asr(m.samples, { language: m.language, task: "transcribe", chunk_length_s: 30, stride_length_s: 5 });
    post({ id: m.id, type: "done", text: (Array.isArray(out) ? out[0] : out).text });
  } catch (err) {
    post({ id: m.id, type: "error", message: err instanceof Error ? err.message : String(err) });
  }
});
