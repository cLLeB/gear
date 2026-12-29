// Voice input for the AI composer, over whichever engine the user picked.

import { useCallback, useEffect, useRef, useState } from "react";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { cloudProvider, explainVoiceError, resolveLanguage, systemVoice, type VoiceEngine } from "./engines";
import { canRecord, peak, record, toSamples } from "./recorder";
import { startSystem } from "./systemSession";
import { utteranceGate } from "./turns";
import { transcribeWhisper, useWhisper } from "./whisper";

type State = "idle" | "starting" | "recording" | "transcribing";
/** Quieter than this for the whole recording: nothing was said. */
const SILENCE_PEAK = 0.01;

export interface VoiceProblem {
  message: string;
  settings?: "privacy" | "microphone" | "language" | "sound";
}

interface Live {
  stop: () => void;
  cancel: () => void;
}

/** Hands-free, a recording nobody speaks into is started over this often, to keep it small. */
const EMPTY_RECORDING_MS = 45_000;

export function useVoice({ onResult, handsFree, cutIn }: { onResult: (text: string) => void; /** Recordings end by themselves when the user stops talking. */ handsFree?: () => boolean; /** The user is talking already, over this much noise. */ cutIn?: () => number | null }) {
  const engine = usePreferencesStore((s) => s.voiceEngine);
  const hasCloudKey = useChatStore((s) => cloudProvider(s.apiKeys) !== null);
  const whisperReady = useWhisper((s) => s.status === "ready");
  const [state, setState] = useState<State>("idle");
  const [partial, setPartial] = useState("");
  const [problem, setProblem] = useState<VoiceProblem | null>(null);
  const [choosing, setChoosing] = useState(false);
  const live = useRef<Live | null>(null);
  // Bumped on cancel, so late events from an old session are ignored.
  const turn = useRef(0);
  const deliver = useRef(onResult);
  deliver.current = onResult;
  const free = useRef(handsFree);
  free.current = handsFree;
  const already = useRef(cutIn);
  already.current = cutIn;

  const ready = engine === "system" || (engine === "cloud" && hasCloudKey) || (engine === "whisper" && whisperReady);

  const finish = useCallback((error: string | null) => {
    live.current = null;
    setPartial("");
    setState("idle");
    setProblem(error ? explainVoiceError(error) : null);
  }, []);

  const cancel = useCallback(() => {
    turn.current++;
    live.current?.cancel();
    finish(null);
  }, [finish]);

  const start = useCallback(async () => {
    if (live.current) return;
    if (!ready || !engine) return setChoosing(true);
    const mine = ++turn.current;
    const current = () => turn.current === mine;
    setProblem(null);
    setState("starting");
    try {
      const session = engine === "system" ? await startLive() : await startRecording(engine);
      if (!current()) return session.cancel();
      live.current = session;
      setState("recording");
    } catch (e) {
      if (current()) finish(errorCode(e));
    }

    async function startLive(): Promise<Live> {
      const language = resolveLanguage(usePreferencesStore.getState().voiceLanguage, "system", await systemVoice());
      let ended = false;
      const s = await startSystem(language, {
        onPartial: (t) => current() && setPartial(t),
        onFinal: (t) => {
          if (!current()) return;
          setPartial("");
          deliver.current(t);
        },
        onEnd: (reason) => {
          ended = true;
          // Hands-free, a turn nobody spoke in is normal.
          if (current()) finish(reason === "nothing-heard" && free.current?.() ? null : reason);
        },
      });
      if (ended) return { stop: () => {}, cancel: () => {} };
      return { stop: s.stop, cancel: s.stop };
    }

    async function startRecording(kind: Exclude<VoiceEngine, "system">): Promise<Live> {
      const rec = await record();
      let watch: ReturnType<typeof setInterval> | undefined;
      let heard = false;
      const stop = async () => {
        clearInterval(watch);
        // Hands-free and nobody spoke: nothing to send off.
        if (free.current?.() && !heard) {
          rec.cancel();
          if (current()) finish(null);
          return;
        }
        setState("transcribing");
        try {
          const audio = await rec.stop();
          const samples = await toSamples(audio);
          let text = "";
          if (peak(samples) >= SILENCE_PEAK) {
            const language = resolveLanguage(usePreferencesStore.getState().voiceLanguage, kind, null);
            text =
              kind === "whisper"
                ? await transcribeWhisper(samples, language)
                : await (await import("./cloud")).transcribeCloud(audio, useChatStore.getState().apiKeys, language);
          }
          if (!current()) return;
          if (text.trim()) deliver.current(text.trim());
          finish(text.trim() || free.current?.() ? null : "No speech was heard.");
        } catch (e) {
          if (current()) finish(errorCode(e));
        }
      };
      if (free.current?.()) {
        const over = already.current?.() ?? null;
        heard = over !== null;
        const gate = utteranceGate(over);
        const began = Date.now();
        watch = setInterval(() => {
          const now = Date.now();
          const e = gate.feed(rec.level(), now);
          if (e === "start") heard = true;
          if (e === "end" || (!heard && now - began > EMPTY_RECORDING_MS)) void stop();
        }, 50);
      }
      return {
        stop: () => {
          // Pressed by the user: whatever was recorded counts.
          heard = true;
          void stop();
        },
        cancel: () => {
          clearInterval(watch);
          rec.cancel();
        },
      };
    }
  }, [engine, ready, finish]);

  const stop = useCallback(() => {
    const s = live.current;
    if (!s) return;
    s.stop();
  }, []);

  useEffect(
    () => () => {
      turn.current++;
      live.current?.cancel();
    },
    [],
  );

  return {
    engine,
    ready,
    recording: state === "recording",
    /** Waiting for the microphone, or for the words after stopping. */
    working: state === "starting" || state === "transcribing",
    transcribing: state === "transcribing",
    partial,
    problem,
    dismissProblem: () => setProblem(null),
    choosing,
    setChoosing,
    start,
    stop,
    cancel,
    canRecord: canRecord(),
  };
}

export type Voice = ReturnType<typeof useVoice>;

/** getUserMedia failures are told apart by name, everything else by message. */
export function errorCode(e: unknown): string {
  if (e instanceof DOMException && /^(NotAllowed|NotFound)Error$/.test(e.name)) return e.name;
  return e instanceof Error ? e.message : String(e);
}
