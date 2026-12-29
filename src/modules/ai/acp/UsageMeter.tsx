// How full the agent's context is, as a ring next to the composer, with the
// session's cost and the plan's limits behind it.

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { AgentUsage, QuotaMeter } from "./protocol";
import { useAcpStore } from "./store";

/** 33070 → "33k", 1000000 → "1M". */
export function tokens(n: number): string {
  if (n >= 999_500) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

export function usedPercent(u: AgentUsage): number {
  return u.size > 0 ? Math.min(100, Math.round((u.used / u.size) * 100)) : 0;
}

/** "resets 01:50" today or tomorrow, "resets Sun 22:00" further off. */
export function resetsIn(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return at.getTime() - now.getTime() < 24 * 3600_000 ? `resets ${time}` : `resets ${at.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

const tone = (p: number) => (p >= 90 ? "text-red-500" : p >= 70 ? "text-amber-500" : "text-muted-foreground");

function Ring({ percent }: { percent: number }) {
  const r = 6;
  const c = 2 * Math.PI * r;
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" className="-rotate-90">
      <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth="2.2" />
      <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeWidth="2.2" strokeDasharray={`${(c * percent) / 100} ${c}`} strokeLinecap="round" />
    </svg>
  );
}

function Meter({ m }: { m: QuotaMeter }) {
  return (
    <div className="px-2 py-1 text-[11.5px]">
      <div className="flex items-center justify-between gap-2">
        <span>{m.label}</span>
        <span className={cn("font-mono text-[10.5px]", tone(m.usedPercent))}>{Math.round(m.usedPercent)}%</span>
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", m.usedPercent >= 90 ? "bg-red-500" : m.usedPercent >= 70 ? "bg-amber-500" : "bg-primary")} style={{ width: `${Math.min(100, m.usedPercent)}%` }} />
      </div>
      {m.resetsAt && <div className="mt-0.5 text-[10px] text-muted-foreground">{resetsIn(m.resetsAt)}</div>}
    </div>
  );
}

/** The ring; nothing until the agent has said how full its context is. */
export function UsageMeter() {
  const engine = useAcpStore((s) => s.engine);
  const usage = useAcpStore((s) => s.usage);
  const quota = useAcpStore((s) => s.quota);
  const account = useAcpStore((s) => s.account);
  const busy = useAcpStore((s) => s.status === "working" || s.status === "starting");
  const send = useAcpStore((s) => s.send);
  if (engine === "gear" || (!usage && !quota.length)) return null;
  const p = usage ? usedPercent(usage) : 0;
  const limit = quota.reduce<QuotaMeter | null>((top, m) => (!top || m.usedPercent > top.usedPercent ? m : top), null);
  const title = [usage && `Context: ${tokens(usage.used)} of ${tokens(usage.size)} tokens (${p}%)`, limit && `${limit.label}: ${Math.round(limit.usedPercent)}% used`].filter(Boolean).join("\n");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn("flex h-6 shrink-0 items-center gap-1 rounded-md px-1 text-[10.5px] hover:bg-accent", tone(Math.max(p, limit?.usedPercent ?? 0)))} title={title} data-acp-usage aria-label={title}>
          <Ring percent={usage ? p : (limit?.usedPercent ?? 0)} />
          {usage && p >= 50 ? <span className="font-mono">{p}%</span> : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-64 p-1">
        {usage && (
          <>
            <DropdownMenuLabel className="text-[11px] font-medium">Context</DropdownMenuLabel>
            <div className="px-2 pb-1 text-[11.5px]">
              <div className="flex justify-between">
                <span>
                  {tokens(usage.used)} of {tokens(usage.size)} tokens
                </span>
                <span className={cn("font-mono text-[10.5px]", tone(p))}>{p}%</span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
                <div className={cn("h-full rounded-full", p >= 90 ? "bg-red-500" : p >= 70 ? "bg-amber-500" : "bg-primary")} style={{ width: `${p}%` }} />
              </div>
              {usage.cost && usage.cost.amount > 0 && (
                <div className="mt-1 text-[10px] text-muted-foreground" title="What this session would have cost with an API key; a subscription isn't billed per token.">
                  This session: {usage.cost.currency === "USD" ? "$" : `${usage.cost.currency} `}
                  {usage.cost.amount < 0.01 ? usage.cost.amount.toFixed(4) : usage.cost.amount.toFixed(2)} at API prices
                </div>
              )}
            </div>
            <DropdownMenuItem disabled={busy} onSelect={() => void send("/compact")} className="text-[12px]" title="Summarise the conversation so far to free up context">
              Compact now
            </DropdownMenuItem>
          </>
        )}
        {quota.length > 0 && (
          <>
            {usage && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-[11px] font-medium">Plan usage</DropdownMenuLabel>
            {quota.map((m) => (
              <Meter key={m.label} m={m} />
            ))}
          </>
        )}
        {account && <div className="truncate border-t border-border/50 px-2 pb-0.5 pt-1.5 text-[10px] text-muted-foreground">{account}</div>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
