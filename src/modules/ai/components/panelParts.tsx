// Building blocks shared by both AI conversations (Gear's own agent and the
// subscription agents), so the panel looks and behaves the same whichever
// engine answers.

import { AiMagicIcon, Alert02Icon, Bug01Icon, File01Icon, GitCompareIcon, TestTube01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ComponentProps, type ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/utils";

type Icon = ComponentProps<typeof HugeiconsIcon>["icon"];

export type Suggestion = { label: string; icon: Icon; text: string };

/** Starting points that work in any project. */
export const CODE_SUGGESTIONS: Suggestion[] = [
  { label: "Explain this file", icon: File01Icon, text: "Explain what the file I have open does, and how it fits into the project." },
  { label: "Fix the last error", icon: Bug01Icon, text: "Look at the last error in my terminal or Run panel and fix it." },
  { label: "Write tests", icon: TestTube01Icon, text: "Write tests for the file I have open, matching the project's test setup." },
  { label: "Review changes", icon: GitCompareIcon, text: "Review my uncommitted changes for bugs and anything I missed." },
];

export function PanelEmptyState({
  title,
  subtitle,
  suggestions = CODE_SUGGESTIONS,
  onPick,
  notice,
  footer,
}: {
  title: string;
  subtitle: string;
  suggestions?: Suggestion[];
  onPick: (text: string) => void;
  /** Shown above everything, e.g. "connect a model". */
  notice?: ReactNode;
  /** Shown under the suggestions. */
  footer?: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-6 text-center" data-ai-empty>
      {notice}
      <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/12 text-primary">
        <HugeiconsIcon icon={AiMagicIcon} size={20} />
      </div>
      <div className="space-y-1">
        <div className="text-[14px] font-semibold">{title}</div>
        <div className="max-w-64 text-[11.5px] leading-relaxed text-muted-foreground">{subtitle}</div>
      </div>
      <div className="grid w-full max-w-sm grid-cols-2 gap-1.5">
        {suggestions.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => onPick(s.text)}
            className="flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-2.5 py-2 text-left text-[11.5px] hover:border-primary/40 hover:bg-muted/50"
          >
            <HugeiconsIcon icon={s.icon} size={13} className="shrink-0 text-muted-foreground" />
            <span className="truncate">{s.label}</span>
          </button>
        ))}
      </div>
      {footer}
    </div>
  );
}

/** Three bouncing dots, a label, and the seconds so far once it takes a while. */
export function WorkingDots({ label, stoppable }: { label: string; /** Esc in the message box stops it. */ stoppable?: boolean }) {
  const [start] = useState(() => Date.now());
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const s = Math.floor((Date.now() - start) / 1000);
  return (
    <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground" data-ai-working>
      <span className="flex gap-0.5">
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 animate-bounce rounded-full bg-primary/70" style={{ animationDelay: `${i * 120}ms` }} />
        ))}
      </span>
      <span className="truncate">{label}</span>
      {s >= 3 && <span className="font-mono text-[10.5px]">{s}s</span>}
      {stoppable && s >= 3 && <span className="text-[10.5px] opacity-70">· Esc to stop</span>}
    </div>
  );
}

export function ErrorCard({ title, message, actionLabel, onAction, children }: { title?: string; message: string; actionLabel: string; onAction: () => void; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" data-ai-error>
      <HugeiconsIcon icon={Alert02Icon} size={13} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        {title && <div className="font-medium">{title}</div>}
        <pre className="whitespace-pre-wrap font-sans leading-relaxed opacity-90">{message}</pre>
        {children}
        <button type="button" onClick={onAction} className="mt-1 font-medium underline opacity-80 hover:opacity-100">
          {actionLabel}
        </button>
      </div>
    </div>
  );
}

/** Your side of the conversation: a right-aligned bubble, with optional chips above it. */
export function UserBubble({ chips, children }: { chips?: ReactNode; children: ReactNode }) {
  return (
    <div className="ml-10 flex flex-col items-end gap-1 self-end">
      {chips}
      <div className={cn("whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary/12 px-3.5 py-2 text-[12.5px] leading-relaxed wrap-break-word")}>{children}</div>
    </div>
  );
}
