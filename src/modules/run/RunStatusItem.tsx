import { useEffect, useState } from "react";
import { basename } from "@/lib/toolkit/pathUtils";
import { cn } from "@/lib/utils";
import { type RunRecord, useRunDock } from "./lib/runDock";

/** The latest run across spaces. */
export function latestRun(runs: Record<string, RunRecord>): RunRecord | null {
  let best: RunRecord | null = null;
  for (const r of Object.values(runs)) if (!best || r.startedAt > best.startedAt) best = r;
  return best;
}

export function runStatusText(run: RunRecord, now: number): { text: string; tone: "busy" | "ok" | "bad" | "muted" } {
  const name = basename(run.file);
  if (run.status === "running") return { text: `▶ ${name} · ${Math.max(0, Math.round((now - run.startedAt) / 1000))}s`, tone: "busy" };
  if (run.status === "stopped") return { text: `■ ${name} stopped`, tone: "muted" };
  if (run.exitCode === null || run.exitCode === 0) return { text: `✓ ${name}`, tone: "ok" };
  return { text: `✗ ${name} · exit ${run.exitCode}`, tone: "bad" };
}

/** Status-bar trace of the Run panel while it is hidden: what's running, or how the last run ended. */
export function RunStatusItem() {
  const open = useRunDock((s) => s.open);
  const run = useRunDock((s) => latestRun(s.runs));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (run?.status !== "running" || open) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [run?.status, open]);
  if (open || !run) return null;
  const { text, tone } = runStatusText(run, now);
  return (
    <button
      type="button"
      onClick={() => useRunDock.getState().show()}
      title="Show the Run panel (Ctrl/Cmd+Shift+Y)"
      className={cn(
        "max-w-56 truncate rounded px-1.5 py-0.5 text-[11px] hover:bg-accent",
        tone === "busy" && "text-sky-500",
        tone === "ok" && "text-emerald-500",
        tone === "bad" && "text-red-500",
        tone === "muted" && "text-muted-foreground",
      )}
    >
      {text}
    </button>
  );
}
