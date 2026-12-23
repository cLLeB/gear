import { Cancel01Icon, Clock01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { stop, useChatStore } from "../store/chatStore";
import { moveFirst, unqueue as unqueueGear, useQueueStore } from "../store/queueStore";
import { splitAttachments, splitContextNote } from "./messageParts";
import { useAcpStore } from "./store";

/** Messages waiting for the agent to finish its turn, in the order they'll go. */
export function QueuedMessages() {
  const queued = useAcpStore((s) => s.queued);
  const unqueue = useAcpStore((s) => s.unqueue);
  const sendNow = useAcpStore((s) => s.sendQueuedNow);
  return <QueueList items={queued.map((q) => ({ ...q, taken: !!q.steering }))} onRemove={unqueue} onNow={sendNow} label="Queued" />;
}

/** The same for Gear's own agent, which takes them after its current step. */
export function GearQueuedMessages() {
  const sessionId = useChatStore((s) => s.activeSessionId);
  const queued = useQueueStore((s) => s.queued);
  const items = queued
    .filter((q) => q.sessionId === sessionId)
    .map((q) => ({ id: q.id, text: q.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n") }));
  return <QueueList items={items} onRemove={unqueueGear} onNow={sendGearNow} label="After this step" />;
}

/** Stops the current step; the run's end sends the first one waiting. */
function sendGearNow(id: number) {
  moveFirst(id);
  stop();
}

function QueueList({ items, onRemove, onNow, label }: { items: { id: number; text: string; taken?: boolean }[]; onRemove: (id: number) => void; onNow: (id: number) => void; label: string }) {
  if (!items.length) return null;
  return (
    <div className="mx-2 mb-2 space-y-1" data-acp-queued>
      {items.map((q) => {
        const { rest: typed } = splitAttachments(q.text);
        const text = splitContextNote(typed).rest.trim() || "(attachments)";
        return (
          <div key={q.id} className="flex items-center gap-2 rounded-xl border border-dashed border-border/70 bg-muted/30 px-2.5 py-1.5 text-[11.5px]">
            <HugeiconsIcon icon={Clock01Icon} size={12} className="shrink-0 text-muted-foreground" />
            <span className="shrink-0 text-[10.5px] text-muted-foreground" title={q.taken ? "It reads this as soon as it finishes what it's writing or running" : undefined}>{q.taken ? "Read at the next step" : label}</span>
            <span className="min-w-0 flex-1 truncate" title={text}>
              {text}
            </span>
            <button type="button" title="Stop what it's doing and send this now" onClick={() => onNow(q.id)} className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-primary hover:bg-primary/10" data-send-now>
              Send now
            </button>
            {!q.taken && <button type="button" aria-label="Remove from the queue" title="Remove from the queue" onClick={() => onRemove(q.id)} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground">
              <HugeiconsIcon icon={Cancel01Icon} size={11} />
            </button>}
          </div>
        );
      })}
    </div>
  );
}
