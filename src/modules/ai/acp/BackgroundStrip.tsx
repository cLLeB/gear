// What the agent left running in the background, above the composer: each
// command, how long it has run or how it ended, its last line and its output.

import { ArrowDown01Icon, ArrowRight01Icon, CancelCircleIcon, CheckmarkCircle02Icon, Loading03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useState } from "react";
import { native } from "@/modules/ai/lib/native";
import { openTextViewer } from "@/modules/compare/CompareDialog";
import { cn } from "@/lib/utils";
import type { BackgroundTask } from "./background";
import { useAcpStore } from "./store";

export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

async function showOutput(b: BackgroundTask) {
  try {
    const r = await native.readFile(b.path);
    openTextViewer(b.command, r.kind === "text" ? r.content : `The output is too large to show here. It is in ${b.path}`);
  } catch (e) {
    openTextViewer(b.command, `Couldn't read ${b.path}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function Row({ b, now }: { b: BackgroundTask; now: number }) {
  const send = useAcpStore((s) => s.send);
  const running = b.exit === null;
  return (
    <div className="flex items-center gap-2 px-2.5 py-1 text-[11.5px]" data-acp-background={b.id}>
      {running ? (
        <HugeiconsIcon icon={Loading03Icon} size={12} className="shrink-0 animate-spin text-sky-500" />
      ) : (
        <HugeiconsIcon icon={b.exit === 0 ? CheckmarkCircle02Icon : CancelCircleIcon} size={12} className={cn("shrink-0", b.exit === 0 ? "text-emerald-500" : "text-red-500")} />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono text-[11px]" title={b.command}>
          {b.command}
        </div>
        {b.last && <div className="truncate text-[10.5px] text-muted-foreground">{b.last}</div>}
      </div>
      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{running ? elapsed(now - b.startedAt) : `exit ${b.exit}`}</span>
      <button type="button" className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] hover:bg-muted" onClick={() => void showOutput(b)}>
        Output
      </button>
      {running && (
        <button type="button" className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] text-red-500 hover:bg-red-500/10" title="Ask the agent to stop it" onClick={() => void send(`Stop the background task ${b.id} (${b.command}).`)}>
          Stop
        </button>
      )}
    </div>
  );
}

/** Nothing until the agent leaves a command running in the background. */
export function BackgroundStrip() {
  const background = useAcpStore((s) => s.background);
  const clear = useAcpStore((s) => s.clearBackground);
  const [open, setOpen] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const running = background.filter((b) => b.exit === null).length;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);
  if (!background.length) return null;
  const ended = background.length - running;
  return (
    <div className="mx-2 mb-2 overflow-hidden rounded-xl border border-border/60 bg-card/60" data-acp-background-strip>
      <div className="flex items-center gap-2 px-2.5 py-1.5 text-[11.5px]">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
          <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={11} className="shrink-0 text-muted-foreground" />
          <span className="font-medium">{running ? `${running} running in the background` : "Background commands"}</span>
          {ended > 0 && <span className="text-muted-foreground">· {ended} ended</span>}
        </button>
        {ended > 0 && (
          <button type="button" className="shrink-0 text-[10.5px] text-muted-foreground hover:text-foreground" onClick={clear}>
            Clear ended
          </button>
        )}
      </div>
      {open && (
        <div className="border-t border-border/40 py-0.5">
          {background.map((b) => (
            <Row key={b.id} b={b} now={now} />
          ))}
        </div>
      )}
    </div>
  );
}
