// A live dictation session with the computer's own recogniser: Windows through
// the backend, macOS through WebKit. Words arrive while the user speaks.

import { Channel, invoke } from "@tauri-apps/api/core";
import { IS_MAC } from "@/lib/platform";
import { webSpeech } from "./engines";

export interface SessionHandlers {
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
  /**
   * Listening ended; `problem` is a code or message when it wasn't asked for,
   * and "nothing-heard" when Windows caught no words at all.
   */
  onEnd: (problem: string | null) => void;
}

/** Ending because of silence is normal, not a problem to report. */
const quiet = (code: string | null) => (code === "silence" || code === "no-speech" || code === "aborted" ? null : code);

export async function startSystem(language: string, h: SessionHandlers): Promise<{ stop: () => void }> {
  if (IS_MAC) return startWebKit(language, h);
  const ch = new Channel<{ kind: "partial"; text: string } | { kind: "final"; text: string } | { kind: "end"; reason: string | null }>();
  // Otherwise a session that never caught a word just switches itself off.
  let heard = false;
  ch.onmessage = (m) => {
    if (m.kind === "end") return h.onEnd(quiet(m.reason) ?? (heard ? null : "nothing-heard"));
    heard ||= m.text.trim() !== "";
    if (m.kind === "partial") h.onPartial(m.text);
    else h.onFinal(m.text);
  };
  await invoke("voice_system_start", { language, onEvent: ch });
  return { stop: () => void invoke("voice_system_stop").catch((e) => h.onEnd(String(e))) };
}

function startWebKit(language: string, h: SessionHandlers): { stop: () => void } {
  const Recognition = webSpeech();
  if (!Recognition) throw new Error("This Mac's web engine has no speech recognition.");
  const rec = new Recognition();
  rec.lang = language;
  rec.continuous = true;
  rec.interimResults = true;
  let problem: string | null = null;
  rec.onresult = (e) => {
    let partial = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) h.onFinal(r[0].transcript);
      else partial += r[0].transcript;
    }
    h.onPartial(partial);
  };
  rec.onerror = (e) => {
    problem = quiet(e.error);
  };
  rec.onend = () => h.onEnd(problem);
  rec.start();
  return { stop: () => rec.stop() };
}
