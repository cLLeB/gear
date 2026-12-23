import { Cancel01Icon, CheckmarkCircle02Icon, Flag01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Spinner } from "@/components/ui/spinner";
import { dropGoal, resumeGoal, useGoals } from "../lib/goal";

/** The goal the AI is working towards, above the message box. */
export function GoalStrip({ id }: { id: string }) {
  const g = useGoals((s) => s.goals[id]);
  if (!g) return null;
  const over = g.state === "met" || g.state === "stuck" || g.state === "stopped";
  return (
    <div className="mx-2 mb-2 flex items-start gap-2 rounded-xl border border-border/60 bg-card/60 px-2.5 py-1.5 text-[11.5px] text-muted-foreground" data-ai-goal={g.state}>
      <span className="mt-0.5 shrink-0">{g.state === "checking" ? <Spinner className="size-3" /> : <HugeiconsIcon icon={g.state === "met" ? CheckmarkCircle02Icon : Flag01Icon} size={13} className={g.state === "met" ? "text-emerald-500" : g.state === "stuck" ? "text-amber-500" : ""} />}</span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-foreground/90" title={g.text}>
          {g.state === "met" ? "Reached: " : "Goal: "}
          {g.text}
        </span>
        {(g.note || g.round > 0) && (
          <span className="line-clamp-2" title={g.note}>
            {g.state === "checking" ? "Checking the work…" : [g.round > 0 && `round ${g.round}`, g.note].filter(Boolean).join(" · ")}
          </span>
        )}
      </span>
      {(g.state === "stuck" || g.state === "stopped") && (
        <button type="button" className="shrink-0 underline underline-offset-2 hover:text-foreground" onClick={() => resumeGoal(id)}>
          Go on
        </button>
      )}
      <button type="button" aria-label={over ? "Dismiss" : "Drop the goal"} title={over ? "Dismiss" : "Drop the goal; the current turn still finishes"} onClick={() => dropGoal(id)} className="shrink-0 rounded p-0.5 hover:text-foreground">
        <HugeiconsIcon icon={Cancel01Icon} size={11} />
      </button>
    </div>
  );
}
