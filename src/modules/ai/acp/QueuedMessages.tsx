import { Cancel01Icon, Clock01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { splitAttachments, splitContextNote } from "./messageParts";
import { useAcpStore } from "./store";

/** Messages waiting for the agent to finish its turn, in the order they'll go. */
export function QueuedMessages() {
  const queued = useAcpStore((s) => s.queued);
  const unqueue = useAcpStore((s) => s.unqueue);
  if (!queued.length) return null;
  return (
    <div className="mx-2 mb-2 space-y-1" data-acp-queued>
      {queued.map((q) => {
        const { rest: typed } = splitAttachments(q.text);
        const text = splitContextNote(typed).rest.trim() || "(attachments)";
        return (
          <div key={q.id} className="flex items-center gap-2 rounded-xl border border-dashed border-border/70 bg-muted/30 px-2.5 py-1.5 text-[11.5px]">
            <HugeiconsIcon icon={Clock01Icon} size={12} className="shrink-0 text-muted-foreground" />
            <span className="shrink-0 text-[10.5px] text-muted-foreground">Queued</span>
            <span className="min-w-0 flex-1 truncate" title={text}>
              {text}
            </span>
            <button type="button" aria-label="Remove from the queue" title="Remove from the queue" onClick={() => unqueue(q.id)} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground">
              <HugeiconsIcon icon={Cancel01Icon} size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
