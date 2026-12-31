// The agent's to-do list kept in view above the message box, as Claude Code
// shows it in its terminal: in a long turn the list itself scrolls away.

import { ArrowDown01Icon, ArrowRight01Icon, Cancel01Icon, CheckListIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { Item, PlanEntry } from "./protocol";
import { useAcpStore } from "./store";

/** The agent's latest plan while some of it is left to do, else null. */
export function openPlan(items: readonly Item[]): PlanEntry[] | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const x = items[i];
    if (x.kind !== "plan") continue;
    return x.entries.some((e) => e.status !== "completed") ? x.entries : null;
  }
  return null;
}

/** What the agent is on: the step in progress, else the next one waiting. */
export function currentStep(entries: readonly PlanEntry[]): PlanEntry | null {
  return entries.find((e) => e.status === "in_progress") ?? entries.find((e) => e.status === "pending") ?? null;
}

const keyOf = (entries: readonly PlanEntry[]) => entries.map((e) => `${e.status}:${e.content}`).join("\n");

export function PlanStrip() {
  // An earlier chat being read: its plan is history.
  const entries = useAcpStore((s) => (s.viewing ? null : openPlan(s.items)));
  const [open, setOpen] = useState(false);
  // Closed for this version of the plan; it comes back when the plan moves on.
  const [hidden, setHidden] = useState<string | null>(null);
  if (!entries || hidden === keyOf(entries)) return null;
  const done = entries.filter((e) => e.status === "completed").length;
  const now = currentStep(entries);
  return (
    <div className="mx-2 mb-2 rounded-xl border border-border/60 bg-card/60 text-[11.5px]" data-acp-plan-strip>
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={open} title={open ? "Hide the plan" : "Show the whole plan"}>
          <HugeiconsIcon icon={CheckListIcon} size={13} className="shrink-0 text-muted-foreground" />
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {done}/{entries.length}
          </span>
          <span className="min-w-0 flex-1 truncate" data-acp-plan-now>
            {now?.content}
          </span>
          <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={11} className="shrink-0 text-muted-foreground" />
        </button>
        <button type="button" onClick={() => setHidden(keyOf(entries))} aria-label="Hide until the plan changes" title="Hide until the plan changes" className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground">
          <HugeiconsIcon icon={Cancel01Icon} size={11} />
        </button>
      </div>
      <div className="mx-2.5 mb-1.5 h-0.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(done / entries.length) * 100}%` }} />
      </div>
      {open && (
        <div className="max-h-48 space-y-1 overflow-y-auto px-2.5 pb-2" data-acp-plan-strip-list>
          {entries.map((e, i) => (
            <div key={i} className={cn("flex items-start gap-2", e.status === "completed" && "text-muted-foreground line-through")}>
              <span className={cn("mt-1 size-2 shrink-0 rounded-full border", e.status === "completed" ? "border-emerald-500 bg-emerald-500" : e.status === "in_progress" ? "border-sky-500 bg-sky-500/40" : "border-muted-foreground/50")} />
              <span>{e.content}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
