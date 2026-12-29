import { describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...a: unknown[]) => invoke(...a),
  Channel: class {
    onmessage: ((m: unknown) => void) | null = null;
  },
}));
vi.mock("@/lib/platform", () => ({ IS_MAC: false, IS_WINDOWS: true }));

import { EMPTY_PROVIDER_KEYS } from "@/modules/ai/lib/keyring";
import { proxyFetch } from "@/modules/ai/lib/proxyFetch";
import { appendSpeech, cloudProvider, explainVoiceError, languagesFor, pickTranscriber, resolveLanguage, type SystemVoice } from "./engines";
import { peak } from "./recorder";
import { startSystem } from "./systemSession";

const win: SystemVoice = { available: true, languages: ["en-GB", "fr-FR"], default_language: "en-GB" };

describe("voice language", () => {
  it("uses the computer's own dictation languages", () => {
    expect(resolveLanguage("", "system", win, "en-US")).toBe("en-GB");
    expect(resolveLanguage("fr-FR", "system", win)).toBe("fr-FR");
    // Same language, other region; then a language the computer lacks.
    expect(resolveLanguage("fr-CA", "system", win)).toBe("fr-FR");
    expect(resolveLanguage("de", "system", win)).toBe("en-GB");
    expect(languagesFor("system", win)).toEqual(["en-GB", "fr-FR"]);
  });
  it("gives Whisper-style engines a bare language code", () => {
    expect(resolveLanguage("", "whisper", null, "fr-FR")).toBe("fr");
    expect(resolveLanguage("en-GB", "cloud", null, "fr-FR")).toBe("en");
  });
});

describe("cloud speech model", () => {
  it("is available with a Groq or OpenAI key only", () => {
    expect(cloudProvider({ ...EMPTY_PROVIDER_KEYS, anthropic: "x" })).toBeNull();
    expect(cloudProvider({ ...EMPTY_PROVIDER_KEYS, openai: "x" })).toBe("openai");
    expect(cloudProvider({ ...EMPTY_PROVIDER_KEYS, openai: "x", groq: "y" })).toBe("groq");
  });
  it("comes from the provider's live list, newest first", () => {
    const openai = [
      { id: "whisper-1", created: "2023-02-27" },
      { id: "gpt-9-transcribe", created: "2027-01-01" },
      { id: "gpt-9-transcribe-diarize", created: "2027-02-01" },
      { id: "gpt-9", created: "2027-03-01" },
    ];
    expect(pickTranscriber("openai", openai)).toBe("gpt-9-transcribe");
    expect(pickTranscriber("openai", [])).toBe("whisper-1");
    expect(pickTranscriber("groq", [{ id: "whisper-large-v3" }, { id: "whisper-large-v3-turbo" }])).toBe("whisper-large-v3-turbo");
  });
});

describe("what the user sees", () => {
  it("explains a blocked engine and links the setting that fixes it", () => {
    expect(explainVoiceError("privacy").settings).toBe("privacy");
    expect(explainVoiceError("NotAllowedError").settings).toBe("microphone");
    expect(explainVoiceError("No speech was heard.")).toEqual({ message: "No speech was heard." });
  });
  it("adds speech after typed text", () => {
    expect(appendSpeech("", " fix the bug ")).toBe("fix the bug");
    expect(appendSpeech("Please", "fix it")).toBe("Please fix it");
    expect(appendSpeech("Please\n", "fix it")).toBe("Please\nfix it");
    expect(appendSpeech("Please", "  ")).toBe("Please");
  });
  it("tells silence from speech", () => {
    expect(peak(new Float32Array([0, 0.001, -0.002]))).toBeLessThan(0.01);
    expect(peak(new Float32Array([0, -0.4]))).toBeCloseTo(0.4);
  });
});

describe("Windows dictation session", () => {
  it("streams words and treats silence as a normal end", async () => {
    const seen: string[] = [];
    let channel: { onmessage: (m: unknown) => void } | undefined;
    invoke.mockImplementation(async (cmd: string, a?: { onEvent: typeof channel }) => {
      if (cmd === "voice_system_start") channel = a?.onEvent;
    });
    const s = await startSystem("en-GB", {
      onPartial: (t) => seen.push(`~${t}`),
      onFinal: (t) => seen.push(t),
      onEnd: (p) => seen.push(`end:${p}`),
    });
    channel?.onmessage({ kind: "partial", text: "open the" });
    channel?.onmessage({ kind: "final", text: "Open the file." });
    channel?.onmessage({ kind: "end", reason: "silence" });
    channel?.onmessage({ kind: "end", reason: "microphone" });
    expect(seen).toEqual(["~open the", "Open the file.", "end:null", "end:microphone"]);
    s.stop();
    expect(invoke).toHaveBeenLastCalledWith("voice_system_stop");
  });
  it("says so when a session ends without catching a word", async () => {
    const seen: (string | null)[] = [];
    let channel: { onmessage: (m: unknown) => void } | undefined;
    invoke.mockImplementation(async (cmd: string, a?: { onEvent: typeof channel }) => {
      if (cmd === "voice_system_start") channel = a?.onEvent;
    });
    await startSystem("en-GB", { onPartial: () => {}, onFinal: () => {}, onEnd: (p) => seen.push(p) });
    channel?.onmessage({ kind: "partial", text: " " });
    channel?.onmessage({ kind: "end", reason: "silence" });
    channel?.onmessage({ kind: "end", reason: "canceled" });
    expect(seen).toEqual(["nothing-heard", "canceled"]);
    expect(explainVoiceError("nothing-heard").settings).toBe("sound");
  });
});

describe("audio uploads through the proxy", () => {
  it("keeps multipart bytes and boundary intact", async () => {
    let sent: { headers: Record<string, string>; body: number[] } | undefined;
    invoke.mockImplementation(async (_cmd: string, a: { headers: Record<string, string>; body: number[]; onEvent: { onmessage: (m: unknown) => void } }) => {
      sent = a;
      a.onEvent.onmessage({ kind: "headers", status: 200, headers: {} });
      a.onEvent.onmessage({ kind: "end" });
    });
    const audio = new Uint8Array([0, 255, 128, 13, 10, 200]);
    const form = new FormData();
    form.append("model", "whisper-1");
    form.append("file", new Blob([audio], { type: "audio/webm" }), "a.webm");
    await proxyFetch("https://api.test/v1/audio/transcriptions", { method: "POST", headers: { authorization: "Bearer k" }, body: form });
    expect(sent?.headers.authorization).toBe("Bearer k");
    const back = await new Response(new Uint8Array(sent!.body), { headers: sent!.headers }).formData();
    expect(back.get("model")).toBe("whisper-1");
    expect(new Uint8Array(await (back.get("file") as File).arrayBuffer())).toEqual(audio);
  });
});
