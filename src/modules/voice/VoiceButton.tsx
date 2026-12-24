// The microphone button, and the menu where the user picks what turns their
// voice into text. Right-click the button to change it later.

import { Mic01Icon, Settings01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { openSettingsWindow } from "@/modules/settings/openSettingsWindow";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { setSpeechRate, setSpeechVoice, setVoiceEngine, setVoiceLanguage } from "@/modules/settings/store";
import { listVoices, stopSpeaking, trySpeech } from "./speak";
import { cloudProvider, languageName, languagesFor, SYSTEM_NAME, type SystemVoice, systemVoice, type VoiceEngine } from "./engines";
import type { Voice } from "./useVoice";
import { installWhisper, removeWhisper, useWhisper, WHISPER_DOWNLOAD_MB, whisperSupported } from "./whisper";
import { IS_MAC } from "@/lib/platform";

export function VoiceButton({ voice, className }: { voice: Voice; className?: string }) {
  const title = voice.recording
    ? "Stop listening"
    : voice.transcribing
      ? "Turning speech into text…"
      : voice.ready
        ? "Voice input (right-click to change engine)"
        : "Voice input: choose how it works";
  return (
    <Popover open={voice.choosing} onOpenChange={voice.setChoosing}>
      <PopoverAnchor asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          title={title}
          aria-label={title}
          aria-pressed={voice.recording}
          disabled={voice.working}
          onClick={() => (voice.recording ? voice.stop() : void voice.start())}
          onContextMenu={(e) => {
            e.preventDefault();
            if (!voice.recording) voice.setChoosing(true);
          }}
          className={cn(
            "size-7 shrink-0 rounded-lg text-muted-foreground hover:text-foreground",
            voice.recording && "bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive",
            className,
          )}
          data-voice-button
        >
          {voice.recording ? (
            <span className="size-2.5 animate-pulse rounded-[3px] bg-destructive" />
          ) : voice.working ? (
            <Spinner className="size-3" />
          ) : (
            <HugeiconsIcon icon={Mic01Icon} size={14} strokeWidth={1.75} />
          )}
        </Button>
      </PopoverAnchor>
      <PopoverContent align="end" side="top" className="w-84 p-1.5" data-voice-chooser>
        <VoiceChooser canRecord={voice.canRecord} onDone={() => voice.setChoosing(false)} />
      </PopoverContent>
    </Popover>
  );
}

function VoiceChooser({ canRecord, onDone }: { canRecord: boolean; onDone: () => void }) {
  const engine = usePreferencesStore((s) => s.voiceEngine);
  const language = usePreferencesStore((s) => s.voiceLanguage);
  const provider = useChatStore((s) => cloudProvider(s.apiKeys));
  const whisper = useWhisper();
  const [system, setSystem] = useState<SystemVoice | null>(null);
  useEffect(() => {
    void systemVoice().then(setSystem);
  }, []);

  const pick = (e: VoiceEngine) => {
    void setVoiceEngine(e);
    onDone();
  };
  const languages = languagesFor(engine || "system", system);

  return (
    <div className="flex flex-col gap-0.5">
      <p className="px-2 pt-1 pb-1.5 text-[11px] text-muted-foreground">What should turn your voice into text?</p>

      {system?.available && (
        <Choice
          name={SYSTEM_NAME}
          tag="built in"
          selected={engine === "system"}
          onPick={() => pick("system")}
          detail={
            IS_MAC
              ? "Free, nothing to download. Words appear as you speak. macOS may send audio to Apple."
              : "Free, nothing to download. Words appear as you speak. Audio goes to Microsoft; Windows' online speech setting must be on."
          }
          id="system"
        />
      )}

      <Choice
        name={provider ? `${provider === "groq" ? "Groq" : "OpenAI"} (your API key)` : "OpenAI or Groq"}
        tag={provider ? "key saved" : "needs a key"}
        selected={engine === "cloud" && !!provider}
        disabled={!canRecord}
        onPick={() => {
          if (provider) return pick("cloud");
          openSettingsWindow("models");
          onDone();
        }}
        detail={provider ? "Very accurate. Audio goes to the provider and is billed to your key." : "Very accurate. Click to add a key in Settings."}
        id="cloud"
      />

      {whisperSupported() && (
        <Choice
          name="Whisper on this computer"
          tag={whisper.status === "ready" ? "downloaded" : `${WHISPER_DOWNLOAD_MB} MB download`}
          selected={engine === "whisper" && whisper.status === "ready"}
          disabled={!canRecord || whisper.status === "downloading"}
          onPick={() => {
            if (whisper.status === "ready") return pick("whisper");
            void installWhisper().then((ok) => ok && void setVoiceEngine("whisper"));
          }}
          detail={
            whisper.status === "ready"
              ? "Free, private and offline: your audio never leaves this computer."
              : "Free, private and offline. Click to download it once; nothing is installed until you do."
          }
          id="whisper"
        />
      )}
      {whisper.status === "downloading" && (
        <div className="flex items-center gap-2 px-2 pb-1 text-[10.5px] text-muted-foreground">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-foreground/60 transition-[width]" style={{ width: `${Math.round(whisper.progress * 100)}%` }} />
          </div>
          {Math.round(whisper.progress * 100)}%
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => void removeWhisper()}>
            Cancel
          </button>
        </div>
      )}
      {whisper.error && <p className="px-2 pb-1 text-[10.5px] text-destructive">{whisper.error}</p>}
      {!canRecord && !system?.available && (
        <p className="px-2 pb-1 text-[10.5px] text-muted-foreground">This system doesn't let Gear record the microphone.</p>
      )}

      <div className="mt-1 flex items-center gap-2 border-t border-border/50 px-2 pt-2 pb-1 text-[11px]">
        <label className="flex min-w-0 flex-1 items-center gap-2 text-muted-foreground">
          Language
          <select
            value={language}
            onChange={(e) => void setVoiceLanguage(e.target.value)}
            className="h-6 min-w-0 flex-1 rounded-md border border-border/60 bg-background px-1.5 text-[11px] text-foreground outline-none"
            data-voice-language
          >
            <option value="">Same as this computer</option>
            {language && !languages.includes(language) && <option value={language}>{languageName(language)}</option>}
            {languages.map((l) => (
              <option key={l} value={l}>
                {languageName(l)}
              </option>
            ))}
          </select>
        </label>
        {whisper.status === "ready" && (
          <button
            type="button"
            className="shrink-0 text-muted-foreground underline underline-offset-2 hover:text-foreground"
            onClick={() => {
              if (engine === "whisper") void setVoiceEngine("");
              void removeWhisper();
            }}
          >
            Remove Whisper
          </button>
        )}
      </div>
      <SpokenReplies />
    </div>
  );
}

/** Who reads the replies, and how fast. */
function SpokenReplies() {
  const voice = usePreferencesStore((s) => s.speechVoice);
  const rate = usePreferencesStore((s) => s.speechRate);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    void listVoices().then(setVoices);
    return () => stopSpeaking();
  }, []);
  if (!voices.length) return null;
  const select = "h-6 rounded-md border border-border/60 bg-background px-1.5 text-[11px] text-foreground outline-none";
  return (
    <div className="flex items-center gap-2 px-2 pb-1 text-[11px] text-muted-foreground">
      <span className="shrink-0">Replies</span>
      <select value={voice} aria-label="Voice that reads replies" onChange={(e) => void setSpeechVoice(e.target.value).then(trySpeech)} className={cn(select, "min-w-0 flex-1")} data-speech-voice>
        <option value="">Voice for my language</option>
        {voices.map((v) => (
          <option key={v.voiceURI} value={v.voiceURI}>
            {v.name}
          </option>
        ))}
      </select>
      <select value={rate} aria-label="Reading speed" onChange={(e) => void setSpeechRate(Number(e.target.value)).then(trySpeech)} className={cn(select, "shrink-0")} data-speech-rate>
        {[0.8, 1, 1.2, 1.4, 1.7, 2].map((r) => (
          <option key={r} value={r}>
            {r}×
          </option>
        ))}
      </select>
    </div>
  );
}

function Choice({ id, name, tag, detail, selected, disabled, onPick }: { id: string; name: string; tag: string; detail: string; selected: boolean; disabled?: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onPick}
      data-voice-choice={id}
      className={cn(
        "flex items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-60",
        selected && "bg-accent/50",
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-1.5 text-[12px]">
          {name}
          <span className="rounded bg-muted px-1 text-[9.5px] text-muted-foreground">{tag}</span>
        </span>
        <span className="text-[10.5px] leading-snug text-muted-foreground">{detail}</span>
      </span>
      {selected && <HugeiconsIcon icon={Tick02Icon} size={13} strokeWidth={2} className="mt-0.5 shrink-0" />}
    </button>
  );
}

/** Under the text box: what was heard so far, or what went wrong and how to fix it. */
export function VoiceStatus({ voice }: { voice: Voice }) {
  if (voice.recording || voice.working)
    return (
      <div className="flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground" data-voice-status>
        {voice.recording ? <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-destructive" /> : <Spinner className="size-3" />}
        <span className="truncate">{voice.partial || (voice.recording ? "Listening…" : voice.transcribing ? "Turning speech into text…" : "Starting…")}</span>
      </div>
    );
  if (!voice.problem) return null;
  const { message, settings } = voice.problem;
  const link = "shrink-0 underline underline-offset-2 hover:text-foreground";
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-[11px] text-muted-foreground" data-voice-status>
      <span>{message}</span>
      {settings && (
        <button type="button" className={cn(link, "inline-flex items-center gap-1")} onClick={() => void invoke("voice_open_settings", { page: settings }).catch(() => {})}>
          <HugeiconsIcon icon={Settings01Icon} size={11} strokeWidth={1.75} />
          Open {IS_MAC ? "System Settings" : "Windows settings"}
        </button>
      )}
      <button type="button" className={link} onClick={() => voice.setChoosing(true)}>
        Use another engine
      </button>
      <button type="button" className={link} onClick={voice.dismissProblem}>
        Dismiss
      </button>
    </div>
  );
}
