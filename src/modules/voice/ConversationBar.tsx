// What a hands-free conversation looks like in the message box: whose turn it
// is, the words heard so far, and how to cut in or stop.

import { AudioWave01Icon, CallEnd01Icon, Mic01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type Conversation, type Phase, useConversation } from "./conversation";
import type { Voice } from "./useVoice";

const LABEL: Record<Phase, string> = {
  listening: "Listening…",
  thinking: "Working…",
  speaking: "Talking…",
  waiting: "Waiting for your answer above",
};

export function ConversationButton({ conversation }: { conversation: Conversation }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      title="Talk with the AI hands-free"
      aria-label="Talk with the AI hands-free"
      onClick={conversation.start}
      className="size-7 shrink-0 rounded-lg text-muted-foreground hover:text-foreground"
      data-conversation-start
    >
      <HugeiconsIcon icon={AudioWave01Icon} size={14} strokeWidth={1.75} />
    </Button>
  );
}

export function ConversationBar({ conversation, voice }: { conversation: Conversation; voice: Voice }) {
  const phase = useConversation((s) => s.phase);
  const label = phase !== "listening" ? LABEL[phase] : voice.transcribing ? "Turning speech into text…" : voice.recording ? voice.partial || LABEL.listening : "Getting the microphone ready…";
  const busy = phase === "thinking" || phase === "speaking";
  return (
    <div className="flex items-center gap-2 rounded-lg bg-muted/50 py-1 pr-1 pl-2" role="status" aria-live="polite" data-conversation={phase}>
      <span className="flex h-3.5 w-4 shrink-0 items-center justify-center gap-[2px]" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className={cn("w-[3px] rounded-full", phase === "listening" ? "bg-destructive" : "bg-foreground/60", phase === "thinking" || phase === "waiting" ? "h-[3px]" : "h-full", phase !== "waiting" && "animate-pulse")}
            style={{ animationDelay: `${i * 180}ms`, transform: phase === "listening" || phase === "speaking" ? `scaleY(${i === 1 ? 1 : 0.6})` : undefined }}
          />
        ))}
      </span>
      <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">{label}</span>
      {busy && (
        <Button type="button" size="sm" variant="ghost" className="h-6 gap-1 rounded-md px-1.5 text-[11px]" onClick={conversation.interrupt} title="Stop it talking and say something" data-conversation-interrupt>
          <HugeiconsIcon icon={Mic01Icon} size={12} strokeWidth={1.75} />
          Speak
        </Button>
      )}
      <Button type="button" size="sm" variant="ghost" className="h-6 gap-1 rounded-md px-1.5 text-[11px] text-destructive hover:text-destructive" onClick={conversation.end} data-conversation-end>
        <HugeiconsIcon icon={CallEnd01Icon} size={12} strokeWidth={1.75} />
        End
      </Button>
    </div>
  );
}
