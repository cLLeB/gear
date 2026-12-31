// The agents at work: every chat that is running, waits for the user or has
// just finished, and those with their own copy of the project.

import { Add01Icon, Delete02Icon, FolderOpenIcon, GitCompareIcon, Robot01Icon, StopIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ComponentProps, useEffect, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { app } from "@/app/appBridge";
import type { SessionMeta } from "../lib/sessions";
import { bringOver, type Changed, changesIn, copyOf, type ProjectCopy, reviewCopy } from "../lib/worktreeAgent";
import { useChatStore } from "../store/chatStore";
import { type Run, useRuns } from "../store/runsStore";
import { showRun } from "./BackgroundRuns";

const ORDER = { waiting: 0, failed: 1, done: 2, working: 3, idle: 4 } as const;
const WORDS = { waiting: "needs you", failed: "stopped with an error", done: "done", working: "working", idle: "idle" } as const;

export function listed(sessions: readonly SessionMeta[], runs: Record<string, Run>): { session: SessionMeta; run: Run }[] {
  return sessions
    .flatMap((session) => {
      const run = runs[session.id] ?? { state: "idle" as const, since: session.updatedAt };
      return run.state !== "idle" || session.copy ? [{ session, run }] : [];
    })
    .sort((a, b) => ORDER[a.run.state] - ORDER[b.run.state] || b.run.since - a.run.since);
}

export function AgentsMenu() {
  const [open, setOpen] = useState(false);
  const sessions = useChatStore((s) => s.sessions);
  const active = useChatStore((s) => s.activeSessionId);
  const runs = useRuns((s) => s.runs);
  const rows = listed(sessions, runs);
  const others = rows.filter((r) => r.session.id !== active);
  const needs = others.filter((r) => r.run.state === "waiting" || r.run.state === "failed" || r.run.state === "done").length;
  const working = others.filter((r) => r.run.state === "working").length;
  const start = () => {
    setOpen(false);
    useChatStore.getState().focusInput("/parallel ");
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-ai-agents className={cn("relative flex h-5 items-center gap-1 rounded-md px-1 text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground", (needs > 0 || working > 0) && "text-foreground")} aria-label="Agents" title="Agents working side by side">
          {working > 0 ? <Spinner className="size-3" /> : <HugeiconsIcon icon={Robot01Icon} size={12} strokeWidth={1.75} />}
          {needs + working > 0 && <span className="tabular-nums">{needs + working}</span>}
          {needs > 0 && <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-primary" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-1.5">
        <div className="flex items-center justify-between px-1.5 pt-0.5 pb-1.5">
          <span className="text-[11.5px] font-medium">Agents</span>
          <button type="button" onClick={start} className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground">
            <HugeiconsIcon icon={Add01Icon} size={11} /> New
          </button>
        </div>
        {rows.length === 0 && <p className="px-1.5 pb-1.5 text-[11.5px] text-muted-foreground">Several agents can work at the same time, each in its own copy of the project. Start one with /parallel and the task.</p>}
        <div className="max-h-96 overflow-y-auto">
          {rows.map((r) => (
            <Row key={r.session.id} {...r} current={r.session.id === active} close={() => setOpen(false)} />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Row({ session: s, run, current, close }: { session: SessionMeta; run: Run; current: boolean; close: () => void }) {
  const changes = useChanges(s.id, run.state);
  const dot = run.state === "waiting" ? "bg-primary" : run.state === "failed" ? "bg-destructive" : run.state === "done" ? "bg-emerald-500" : "bg-muted-foreground/40";
  return (
    <div className={cn("group flex items-start gap-2 rounded-lg px-1.5 py-1.5 hover:bg-accent", current && "bg-accent/50")} data-ai-agent={run.state}>
      <span className="mt-1 flex w-3 shrink-0 justify-center">{run.state === "working" ? <Spinner className="size-3" /> : <span className={cn("mt-0.5 size-1.5 rounded-full", dot)} />}</span>
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        onClick={() => {
          showRun(s.id);
          close();
        }}
      >
        <span className="block truncate text-[12px]">{s.title}</span>
        <span className="block truncate text-[10.5px] text-muted-foreground" title={run.error}>
          {[run.state === "working" && run.step ? run.step : (run.error ?? WORDS[run.state]), s.copy ? (changes ? summary(changes) : "own copy") : null].filter(Boolean).join(" · ")}
        </span>
      </button>
      <span className="flex shrink-0 items-center opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
        {run.state === "working" && <Act icon={StopIcon} label="Stop" onClick={() => useChatStore.getState().stopSession(s.id)} />}
        {s.copy && <Act icon={GitCompareIcon} label="Look at its changes" onClick={() => void reviewCopy(s.id)} />}
        {s.copy && <Act icon={Delete02Icon} label="Delete with its copy" onClick={() => useChatStore.getState().deleteSession(s.id)} />}
      </span>
    </div>
  );
}

function Act({ icon, label, onClick }: { icon: ComponentProps<typeof HugeiconsIcon>["icon"]; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="rounded p-1 text-muted-foreground hover:text-foreground">
      <HugeiconsIcon icon={icon} size={12} strokeWidth={1.75} />
    </button>
  );
}

export const summary = (c: Changed[]) => (c.length ? `${c.length} file${c.length === 1 ? "" : "s"}, +${c.reduce((n, x) => n + x.added, 0)} −${c.reduce((n, x) => n + x.removed, 0)}` : "no changes yet");

/** Counted when shown and whenever the agent stops. */
export function useChanges(id: string, state: string, version?: string): Changed[] | null {
  return useCopyChanges(copyOf(id)?.copy ?? null, state, version);
}

export function useCopyChanges(copy: ProjectCopy | null, state: string, version?: string): Changed[] | null {
  const [changes, setChanges] = useState<Changed[] | null>(null);
  const folder = copy?.folder;
  const base = copy?.base;
  useEffect(() => {
    if (!folder || !base || state === "working") return;
    let on = true;
    void changesIn({ copy: { folder, base } as ProjectCopy }).then(
      (c) => on && setChanges(c),
      () => {},
    );
    return () => {
      on = false;
    };
  }, [folder, base, state, version]);
  return changes;
}

/** Above the message box of a chat that works in its own copy. */
export function CopyStrip({ sessionId, busy }: { sessionId: string; busy: boolean }) {
  const copy = useChatStore((s) => s.sessions.find((x) => x.id === sessionId)?.copy);
  if (!copy) return null;
  return <CopyBar copy={copy} busy={busy} look={() => void reviewCopy(sessionId)} bring={() => void bringOver(sessionId)} />;
}

/** What a chat in its own copy changed, to look at and bring into the project. */
export function CopyBar({ copy, busy, look, bring }: { copy: ProjectCopy; busy: boolean; look: () => void; bring: () => void }) {
  const changes = useCopyChanges(copy, busy ? "working" : "idle");
  const link = "shrink-0 underline underline-offset-2 hover:text-foreground disabled:opacity-50 disabled:no-underline";
  return (
    <div className="mx-2 mb-2 flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-2.5 py-1.5 text-[11.5px] text-muted-foreground" data-ai-copy>
      <span className="min-w-0 flex-1 truncate" title={copy.folder}>
        In its own copy{changes ? ` · ${summary(changes)}` : ""}
      </span>
      {!!changes?.length && (
        <>
          <button type="button" className={link} disabled={busy} onClick={look}>
            Look
          </button>
          <button type="button" className={link} disabled={busy} onClick={bring} title="Apply its changes to your project, uncommitted">
            Bring over
          </button>
        </>
      )}
      <button type="button" className="shrink-0 rounded p-0.5 hover:text-foreground" aria-label="Open a terminal in its folder" title="Open a terminal in its folder" onClick={() => app().openTerminal({ cwd: copy.folder })}>
        <HugeiconsIcon icon={FolderOpenIcon} size={12} />
      </button>
    </div>
  );
}
