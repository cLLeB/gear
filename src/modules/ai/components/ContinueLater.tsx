import { useMemo } from "react";
import { useAcpStore } from "../acp/store";
import { GO_ON, limitEnds, useLimitWait, waitThen } from "../lib/limitReset";
import { addSchedule, removeSchedule, useSchedules } from "../lib/schedules";

const clock = (t: number) => {
  const d = new Date(t);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
};

/** Under a "limit reached" error: go on by itself once the limit is over. `chat` is null for an agent's chat. */
export function ContinueLater({ message, chat }: { message: string; chat: string | null }) {
  // Counted from when the error came, not from each time it is drawn.
  const ends = useMemo(() => limitEnds(message), [message]);
  const planned = useSchedules((s) => (chat ? s.list.find((x) => x.chat === chat && x.prompt === GO_ON) : undefined));
  const waiting = useLimitWait((s) => (chat ? null : s.at));
  const at = planned?.next ?? waiting;
  if (!at && !ends) return null;
  const cls = "font-medium underline opacity-80 hover:opacity-100";
  if (at)
    return (
      <div className="mt-1 text-foreground/80" data-continue-later="on">
        Goes on by itself at {clock(at)}, while Gear is open.{" "}
        <button type="button" className={cls} onClick={() => (planned ? removeSchedule(planned.id) : waitThen(null))}>
          Don't
        </button>
      </div>
    );
  // A little later than said: limits end a moment after their time.
  const when = (ends ?? 0) + 45_000;
  return (
    <button
      type="button"
      className={`mt-1 block ${cls}`}
      data-continue-later="off"
      onClick={() => (chat ? addSchedule({ prompt: GO_ON, when: { every: Math.max(5_000, when - Date.now()) }, chat, max: 1 }) : waitThen(when, () => void useAcpStore.getState().send(GO_ON)))}
    >
      Go on by itself at {clock(when)}
    </button>
  );
}
