// The row of small actions under a message: copy, listen, try again, edit, branch.

import { ArrowReloadHorizontalIcon, Copy01Icon, GitBranchIcon, PencilEdit02Icon, StopCircleIcon, Tick02Icon, VolumeHighIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ComponentProps, type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { canSpeak, stopSpeaking, toggleSpeech, useSpeech } from "@/modules/voice/speak";

type Icon = ComponentProps<typeof HugeiconsIcon>["icon"];

function Action({ icon, label, onClick, active }: { icon: Icon; label: string; onClick: () => void; active?: boolean }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick} className={cn("rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground", active && "text-primary")}>
      <HugeiconsIcon icon={icon} size={12} />
    </button>
  );
}

export interface MessageActionsProps {
  id: string;
  text: string;
  /** Replies only: read it aloud. */
  speak?: boolean;
  onRetry?: () => void;
  onEdit?: () => void;
  editLabel?: string;
  onFork?: () => void;
  /** The newest reply keeps its actions visible. */
  pinned?: boolean;
}

export function MessageActions({ id, text, speak, onRetry, onEdit, editLabel = "Edit and resend", onFork, pinned }: MessageActionsProps) {
  const [copied, setCopied] = useState(false);
  const speaking = useSpeech((s) => s.speaking === id);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  // Leaving the chat stops the voice.
  useEffect(() => () => void (useSpeech.getState().speaking === id && stopSpeaking()), [id]);
  return (
    <div className={cn("flex items-center gap-0.5 transition-opacity focus-within:opacity-100 group-hover/msg:opacity-100", pinned || speaking ? "opacity-80" : "opacity-0")} data-ai-actions>
      {text && <Action icon={copied ? Tick02Icon : Copy01Icon} label={copied ? "Copied" : "Copy"} onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))} />}
      {speak && text && canSpeak() && <Action icon={speaking ? StopCircleIcon : VolumeHighIcon} label={speaking ? "Stop reading" : "Read aloud"} onClick={() => toggleSpeech(id, text)} active={speaking} />}
      {onRetry && <Action icon={ArrowReloadHorizontalIcon} label="Try again" onClick={onRetry} />}
      {onEdit && <Action icon={PencilEdit02Icon} label={editLabel} onClick={onEdit} />}
      {onFork && <Action icon={GitBranchIcon} label="Branch into a new chat from here" onClick={onFork} />}
    </div>
  );
}

/** A sent message being rewritten in place. */
export function EditMessage({ initial, onSave, onCancel, footer }: { initial: string; onSave: (text: string) => void; onCancel: () => void; /** More choices, above the buttons. */ footer?: ReactNode }) {
  const [text, setText] = useState(initial);
  const save = () => text.trim() && onSave(text.trim());
  return (
    <div className="flex w-full flex-col gap-1.5 rounded-xl border border-primary/40 bg-primary/[0.06] p-2" data-ai-editing>
      <textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            save();
          }
        }}
        rows={Math.min(10, text.split("\n").length + 1)}
        className="w-full resize-none bg-transparent text-[12.5px] leading-relaxed outline-none"
        aria-label="Edit your message"
      />
      {footer}
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 text-[10.5px] text-muted-foreground">Replaces this message and everything after it.</span>
        <Button type="button" size="sm" variant="ghost" className="h-6 rounded-lg text-[11px]" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" size="sm" className="h-6 rounded-lg text-[11px]" disabled={!text.trim()} onClick={save}>
          Send
        </Button>
      </div>
    </div>
  );
}
