// Talking with the AI hands-free: listen, send when the user stops talking,
// read the reply aloud while it is written, listen again. Talking over the
// reply interrupts it. Uses the speech engine the user picked for dictation
// and the voices already on the computer.

import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { create } from "zustand";
import { watchLevel } from "./recorder";
import { canSpeak, isSpeaking, sayMore, stopSpeaking } from "./speak";
import { endsConversation, interruptGate, nextToSay, pauseAfter } from "./turns";
import type { Voice } from "./useVoice";

export type Phase = "listening" | "thinking" | "speaking" | "waiting";

interface ConversationState {
  on: boolean;
  phase: Phase;
  /** Bumped by the palette command. */
  asked: number;
}

export const useConversation = create<ConversationState>(() => ({ on: false, phase: "listening", asked: 0 }));

/** From the command palette. */
export const toggleConversation = () => useConversation.setState((s) => ({ asked: s.asked + 1 }));

export const inConversation = () => useConversation.getState().on;

/** The noise the user talked over when they cut in just now, for the recording that hears the rest. */
let cutInOver: number | null = null;
export function takeCutIn(): number | null {
  const noise = cutInOver;
  cutInOver = null;
  return noise;
}

/** Goes along with a spoken message; the chat doesn't show it. */
export const SPOKEN_NOTE =
  "<note>The user is talking with you by voice and hears your reply read aloud. Reply the way you would speak: one to three short sentences, no lists, tables or headings, and no code unless they ask to see it. Use your tools as usual; say briefly what you are doing before longer work and what came out of it.</note>";

/** What the chat looks like to someone listening to it. */
export interface ReplyView {
  /** Which chat, to stop reading when the user opens another. */
  chat: string;
  /** Changes with each message of the user's. */
  turn: string;
  /** Everything the AI wrote since that message. */
  text: string;
  busy: boolean;
  waiting: "approval" | "question" | null;
  failed: boolean;
}

const TICK_MS = 120;
/** Nobody spoke for this long: the microphone shouldn't stay open for nothing. */
const QUIET_END_MS = 120_000;
/** An interruption with no words after it was a noise. */
const FALSE_ALARM_MS = 6000;

interface Deps {
  voice: Voice;
  /** Text in the message box, where dictated words land. */
  draft: string;
  clearDraft: () => void;
  submit: () => void;
  reply: () => ReplyView;
}

export interface Conversation {
  start: () => void;
  end: () => void;
  /** Stops the reading and listens. */
  interrupt: () => void;
  /** Words arrived from the microphone. */
  onWords: () => void;
  /** A message went out, spoken or typed. */
  onSent: () => void;
}

const setPhase = (phase: Phase) => {
  if (useConversation.getState().phase !== phase) useConversation.setState({ phase });
};

export function useConversationLoop(deps: Deps): Conversation {
  const d = useRef(deps);
  d.current = deps;
  const on = useConversation((s) => s.on);
  const asked = useConversation((s) => s.asked);
  const s = useRef({
    /** Words came in since listening began. */
    heard: false,
    lastWords: "",
    lastWordAt: 0,
    quietSince: 0,
    listeningSince: 0,
    starts: [] as number[],
    chat: "",
    turn: "",
    readTo: 0,
    sentAt: 0,
    wasBusy: false,
    idleSince: 0,
    announced: "" as string | null,
    interrupted: false,
    falseAlarms: 0,
    micFailed: false,
  }).current;
  const mic = useRef<{ phase: Phase; stop: () => void } | null>(null);

  const closeMic = useCallback(() => {
    mic.current?.stop();
    mic.current = null;
  }, []);

  const end = useCallback(() => {
    if (!useConversation.getState().on) return;
    useConversation.setState({ on: false, phase: "listening" });
    closeMic();
    stopSpeaking();
    d.current.voice.cancel();
  }, [closeMic]);

  const listen = useCallback(
    (interrupted = false) => {
      closeMic();
      cutInOver = null;
      const now = Date.now();
      Object.assign(s, { heard: false, lastWords: "", lastWordAt: now, listeningSince: now, starts: [], interrupted });
      setPhase("listening");
    },
    [closeMic, s],
  );

  const start = useCallback(() => {
    if (useConversation.getState().on) return;
    const { voice } = d.current;
    if (!canSpeak()) return void toast.error("This system has no voices to read replies with");
    // Picking an engine comes first; the choice is the user's.
    if (!voice.ready) return voice.setChoosing(true);
    voice.dismissProblem();
    stopSpeaking();
    s.quietSince = Date.now();
    s.falseAlarms = 0;
    s.micFailed = false;
    useConversation.setState({ on: true });
    listen();
  }, [listen, s]);

  const interrupt = useCallback(() => {
    stopSpeaking();
    listen(true);
  }, [listen]);

  const onWords = useCallback(() => {
    s.heard = true;
  }, [s]);

  const onSent = useCallback(() => {
    if (!useConversation.getState().on) return;
    const r = d.current.reply();
    Object.assign(s, { chat: r.chat, turn: r.turn, readTo: r.text.length, sentAt: Date.now(), wasBusy: false, idleSince: 0, announced: null, quietSince: Date.now() });
    setPhase("thinking");
  }, [s]);

  useEffect(() => {
    if (!asked) return;
    if (useConversation.getState().on) end();
    else start();
  }, [asked, start, end]);

  useEffect(() => {
    if (!on) return;

    const listening = (now: number) => {
      const { voice, draft, clearDraft, submit } = d.current;
      if (voice.problem || voice.choosing) return end();
      const words = `${draft}\n${voice.partial}`;
      if (words !== s.lastWords) {
        s.lastWords = words;
        s.lastWordAt = now;
        if (s.heard || voice.partial) s.quietSince = now;
      }
      const silent = now - s.lastWordAt;
      if (s.heard && draft.trim() && !voice.partial && !voice.transcribing) {
        // A recording ended because the user went quiet; live dictation goes on until we decide.
        if (silent < (voice.engine === "system" ? pauseAfter(draft) : 150)) return;
        s.falseAlarms = 0;
        if (endsConversation(draft)) {
          clearDraft();
          return end();
        }
        return submit();
      }
      // The last words never got confirmed: ending the session settles them.
      if (voice.partial && silent > 3000) {
        s.lastWordAt = now;
        return voice.stop();
      }
      const r = d.current.reply();
      if (s.interrupted && !s.heard && !voice.partial && !voice.transcribing && now - s.listeningSince > FALSE_ALARM_MS) {
        s.interrupted = false;
        s.falseAlarms++;
        // The AI is still at work: go back to hearing what it says.
        if (r.busy || r.waiting) {
          voice.cancel();
          s.announced = null;
          return setPhase("thinking");
        }
      }
      if (now - s.quietSince > QUIET_END_MS && !voice.transcribing) {
        end();
        return void toast.info("The voice conversation ended", { description: "Nothing was said for two minutes." });
      }
      if (voice.recording || voice.working) return;
      s.starts = [...s.starts.filter((t) => now - t < 5000), now];
      if (s.starts.length > 5) {
        end();
        return void toast.error("The microphone keeps stopping", { description: "Right-click the microphone button to pick another speech engine." });
      }
      void voice.start();
    };

    const following = (now: number) => {
      const r = d.current.reply();
      // A saved agent chat gets its live identity just after the message is sent.
      if (r.chat !== s.chat && now - s.sentAt < 3000) s.chat = r.chat;
      if (r.chat !== s.chat) {
        stopSpeaking();
        return listen();
      }
      if (r.turn !== s.turn) {
        s.turn = r.turn;
        s.readTo = 0;
      }
      if (r.busy || r.waiting) {
        s.wasBusy = true;
        s.idleSince = 0;
      } else s.idleSince ||= now;
      // The status can turn a moment before the last words are in.
      const done = !r.busy && now - s.idleSince > 300;
      const { text, next } = nextToSay(r.text, s.readTo, done || !!r.waiting);
      s.readTo = next;
      if (text.trim()) sayMore(text);
      if (r.waiting && s.announced !== r.waiting) {
        s.announced = r.waiting;
        sayMore(r.waiting === "approval" ? "I need your approval. It's on the screen." : "I have a question for you. It's on the screen.");
      }
      if (!r.waiting && s.announced !== "failed") s.announced = null;
      if (done && r.failed && s.wasBusy && s.announced !== "failed") {
        s.announced = "failed";
        sayMore("That didn't work. The details are on the screen.");
      }
      const speaking = isSpeaking();
      if (done && !r.waiting && !speaking && (s.wasBusy || now - s.sentAt > 4000)) {
        s.quietSince = now;
        return listen();
      }
      setPhase(speaking ? "speaking" : r.waiting ? "waiting" : "thinking");
    };

    /** While the AI thinks or talks, loudness alone tells whether the user cuts in. */
    const watchForInterruption = () => {
      const { phase } = useConversation.getState();
      const want = (phase === "thinking" || phase === "speaking") && s.falseAlarms < 2 && !s.micFailed;
      if (mic.current && (!want || mic.current.phase !== phase)) closeMic();
      if (!want || mic.current) return;
      const gate = interruptGate();
      let closed = false;
      let release: (() => void) | null = null;
      const here = {
        phase,
        stop: () => {
          closed = true;
          release?.();
        },
      };
      mic.current = here;
      void watchLevel((level) => {
        if (closed || gate.feed(level, Date.now()) !== "start") return;
        interrupt();
        cutInOver = gate.noise;
      }).then(
        (stop) => {
          release = stop;
          if (closed) stop();
        },
        // No microphone access for the page: the button still interrupts.
        () => {
          s.micFailed = true;
          if (mic.current === here) mic.current = null;
        },
      );
    };

    const t = setInterval(() => {
      const now = Date.now();
      if (useConversation.getState().phase === "listening") listening(now);
      else following(now);
      if (useConversation.getState().on) watchForInterruption();
    }, TICK_MS);
    return () => clearInterval(t);
  }, [on, end, listen, interrupt, closeMic, s]);

  // The window's composer went away: nothing may keep listening or talking.
  useEffect(() => () => end(), [end]);

  return useRef<Conversation>({ start, end, interrupt, onWords, onSent }).current;
}
