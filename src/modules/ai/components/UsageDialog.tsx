import { useState } from "react";
import { create } from "zustand";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatTokens } from "../catalog/normalize";
import { dayKey, setMonthlyLimit, totals, type UsageRow, usd, useUsage } from "../lib/usage";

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
        <DialogTitle className="text-[15px]">Gear AI usage</DialogTitle>
        <DialogDescription className="text-[11.5px]">Estimated from each model's listed prices. Claude Code, Codex and Gemini on your subscription aren't billed per token, so they aren't here.</DialogDescription>
        {open && <Body />}
      </DialogContent>
    </Dialog>
  );
}

function Body() {
  const days = useUsage((s) => s.days);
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
            {lastMonths(12).map((m) => (
              <option key={m} value={m}>
                {monthName(m)}
              </option>
            ))}
          </select>
          <div className="text-[24px] font-semibold tabular-nums" data-usage-total>
            {usd(t.total.cost)}
          </div>
        </div>
        <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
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
        </label>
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
