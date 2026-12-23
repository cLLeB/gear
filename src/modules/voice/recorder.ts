// Records the microphone for the engines that transcribe after you stop.

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];

export function canRecord(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
}

export interface Recording {
  /** Ends the recording and returns the audio. */
  stop(): Promise<Blob>;
  /** Ends it and throws the audio away. */
  cancel(): void;
}

export async function record(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const mimeType = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m));
  // Speech needs little: 32 kbit/s keeps a minute near 250 KB.
  const rec = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const release = () => stream.getTracks().forEach((t) => t.stop());
  const ended = new Promise<void>((r) => {
    rec.onstop = () => r();
  });
  rec.start();
  return {
    stop: async () => {
      if (rec.state !== "inactive") rec.stop();
      await ended;
      release();
      return new Blob(chunks, { type: rec.mimeType || "audio/webm" });
    },
    cancel: () => {
      if (rec.state !== "inactive") rec.stop();
      release();
    },
  };
}

/** Decodes a recording to the 16 kHz mono samples Whisper reads. */
export async function toSamples(audio: Blob): Promise<Float32Array> {
  const RATE = 16_000;
  const ctx = new OfflineAudioContext(1, 1, RATE);
  // Decoding resamples to the context's rate.
  const buf = await ctx.decodeAudioData(await audio.arrayBuffer());
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < ch.length; i++) out[i] += ch[i] / buf.numberOfChannels;
  }
  return out;
}

/** Loudest sample, to tell silence from speech (Whisper invents words for silence). */
export function peak(samples: Float32Array): number {
  let max = 0;
  for (let i = 0; i < samples.length; i++) max = Math.max(max, Math.abs(samples[i]));
  return max;
}
