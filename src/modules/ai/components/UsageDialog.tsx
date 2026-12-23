import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatTokens } from "../catalog/normalize";
import { cn } from "@/lib/utils";
import { byDay, type HourRow, loadClaudeCodeUsage, recent } from "../lib/claudeCodeUsage";
import { dayKey, setMonthlyLimit, totals, type UsageDays, type UsageRow, usd, useUsage } from "../lib/usage";

const useUsageDialog = create<{ open: boolean }>(() => ({ open: false }));
export const openUsage = () => useUsageDialog.setState({ open: true });

function lastMonths(n: number): string[] {
  const now = new Date();
  return Array.from({ length: n }, (_, i) => dayKey(new Date(now.getFullYear(), now.getMonth() - i, 1)).slice(0, 7));
}
const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });

/** What Gear AI has cost, month by month, and the limit that stops it. */
export function UsageDialog() {
  const open = useUsageDialog((s) => s.open);
  return (
    <Dialog open={open} onOpenChange={(o) => useUsageDialog.setState({ open: o })}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-lg" data-usage-dialog>
        <DialogTitle className="text-[15px]">Usage</DialogTitle>
        {open && <Tabs />}
      </DialogContent>
    </Dialog>
  );
}

function Tabs() {
  const [tab, setTab] = useState<"gear" | "claude">("gear");
  return (
    <>
      <div className="flex gap-1 self-start rounded-lg bg-muted/50 p-0.5" role="tablist">
        {(["gear", "claude"] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn("rounded-md px-2.5 py-1 text-[11.5px]", tab === t ? "bg-background font-medium shadow-sm" : "text-muted-foreground")} data-usage-tab={t}>
            {t === "gear" ? "Gear AI" : "Claude Code"}
          </button>
        ))}
      </div>
      <DialogDescription className="text-[11.5px]">
        {tab === "gear" ? "Estimated from each model's listed prices." : "All of Claude Code on this computer, in Gear or not. A subscription isn't billed per token: this is about what the same work costs with an API key."}
      </DialogDescription>
      {tab === "gear" ? <GearUsage /> : <ClaudeUsage />}
    </>
  );
}

function GearUsage() {
  return <Body days={useUsage((s) => s.days)} withLimit />;
}

function ClaudeUsage() {
  const [rows, setRows] = useState<HourRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void loadClaudeCodeUsage().then(setRows, (e) => setError(String(e)));
  }, []);
  const days = useMemo(() => byDay(rows ?? []), [rows]);
  if (error) return <p className="py-6 text-center text-[12px] text-muted-foreground">Couldn't read it: {error}</p>;
  if (!rows) return <p className="py-6 text-center text-[12px] text-muted-foreground">Reading Claude Code's logs…</p>;
  if (!rows.length) return <p className="py-6 text-center text-[12px] text-muted-foreground">Claude Code hasn't been used on this computer in the last three months.</p>;
  const spans = [
    ["Last 5 hours", recent(rows, 5)],
    ["Today", totals(days, dayKey()).total],
    ["Last 7 days", recent(rows, 168)],
  ] as const;
  return (
    <>
      <div className="grid grid-cols-3 gap-2" data-claude-spans>
        {spans.map(([name, r]) => (
          <div key={name} className="rounded-lg border border-border/50 px-2.5 py-1.5">
            <div className="text-[10.5px] text-muted-foreground">{name}</div>
            <div className="text-[14px] font-semibold tabular-nums">{usd(r.cost)}</div>
            <div className="text-[10.5px] text-muted-foreground tabular-nums">{formatTokens(r.output)} written</div>
          </div>
        ))}
      </div>
      <Body days={days} months={3} />
    </>
  );
}

function Body({ days, withLimit = false, months = 12 }: { days: UsageDays; withLimit?: boolean; months?: number }) {
  const limit = useUsage((s) => s.limit);
  const [month, setMonth] = useState(lastMonths(1)[0]);
  const [draft, setDraft] = useState(limit ? String(limit) : "");
  const t = totals(days, month);
  const cell = "py-1 text-right tabular-nums";
  const Row = ({ name, row }: { name: string; row: UsageRow }) => (
    <tr className="border-t border-border/40">
      <td className="max-w-44 truncate py-1 pr-2">{name}</td>
      <td className={cell}>{row.requests}</td>
      <td className={cell}>{formatTokens(row.input)}</td>
      <td className={cell}>{formatTokens(row.output)}</td>
      <td className={cell}>{row.unpriced && !row.cost ? "unknown" : usd(row.cost)}</td>
    </tr>
  );
  const Head = ({ first }: { first: string }) => (
    <thead className="text-[10.5px] text-muted-foreground">
      <tr>
        <th className="py-1 text-left font-normal">{first}</th>
        {["Requests", "In", "Out", "Cost"].map((h) => (
          <th key={h} className="py-1 text-right font-normal">
            {h}
          </th>
        ))}
      </tr>
    </thead>
  );
  return (
    <div className="min-h-0 space-y-4 overflow-y-auto text-[12px]">
      <div className="flex items-end justify-between gap-3">
        <div>
          <select value={month} onChange={(e) => setMonth(e.target.value)} className="bg-transparent text-[11px] text-muted-foreground outline-none" aria-label="Month">
            {lastMonths(months).map((m) => (
              <option key={m} value={m}>
                {monthName(m)}
              </option>
            ))}
          </select>
          <div className="text-[24px] font-semibold tabular-nums" data-usage-total>
            {usd(t.total.cost)}
          </div>
        </div>
        {withLimit && <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
          Monthly limit $
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value.replace(/[^\d.]/g, ""))}
            onBlur={() => setMonthlyLimit(Number(draft) || null)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            placeholder="none"
            inputMode="decimal"
            className="h-7 w-20 text-[12px]"
            data-usage-limit
          />
        </label>}
      </div>
      {t.models.length === 0 ? (
        <p className="py-6 text-center text-muted-foreground">Nothing used in {monthName(month)}.</p>
      ) : (
        <>
          <table className="w-full">
            <Head first="Model" />
            <tbody>
              {t.models.map((m) => (
                <Row key={m.id} name={m.label} row={m.row} />
              ))}
            </tbody>
          </table>
          <table className="w-full">
            <Head first="Day" />
            <tbody>
              {t.byDay.map((d) => (
                <Row key={d.day} name={new Date(`${d.day}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} row={d.row} />
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
