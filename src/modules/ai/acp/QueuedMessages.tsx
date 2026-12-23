import { Cancel01Icon, Clock01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useChatStore } from "../store/chatStore";
import { unqueue as unqueueGear, useQueueStore } from "../store/queueStore";
import { splitAttachments, splitContextNote } from "./messageParts";
import { useAcpStore } from "./store";

/** Messages waiting for the agent to finish its turn, in the order they'll go. */
export function QueuedMessages() {
  const queued = useAcpStore((s) => s.queued);
  const unqueue = useAcpStore((s) => s.unqueue);
  return <QueueList items={queued} onRemove={unqueue} label="Queued" />;
}

/** The same for Gear's own agent, which takes them after its current step. */
export function GearQueuedMessages() {
  const sessionId = useChatStore((s) => s.activeSessionId);
  const queued = useQueueStore((s) => s.queued);
  const items = queued
    .filter((q) => q.sessionId === sessionId)
    .map((q) => ({ id: q.id, text: q.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n") }));
  return <QueueList items={items} onRemove={unqueueGear} label="After this step" />;
}

function QueueList({ items, onRemove, label }: { items: { id: number; text: string }[]; onRemove: (id: number) => void; label: string }) {
  if (!items.length) return null;
  return (
    <div className="mx-2 mb-2 space-y-1" data-acp-queued>
      {items.map((q) => {
        const { rest: typed } = splitAttachments(q.text);
        const text = splitContextNote(typed).rest.trim() || "(attachments)";
        return (
          <div key={q.id} className="flex items-center gap-2 rounded-xl border border-dashed border-border/70 bg-muted/30 px-2.5 py-1.5 text-[11.5px]">
            <HugeiconsIcon icon={Clock01Icon} size={12} className="shrink-0 text-muted-foreground" />
            <span className="shrink-0 text-[10.5px] text-muted-foreground">{label}</span>
            <span className="min-w-0 flex-1 truncate" title={text}>
              {text}
            </span>
            <button type="button" aria-label="Remove from the queue" title="Remove from the queue" onClick={() => onRemove(q.id)} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground">
              <HugeiconsIcon icon={Cancel01Icon} size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
