import { ArrowDown01Icon, ArrowUp01Icon, GitCompareIcon, Undo02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { toast } from "sonner";
import { openCompare } from "@/modules/compare/CompareDialog";
import { confirmPick } from "@/modules/quick-pick/store";
import { changeStats, effective, type FileChange, totals } from "./changes";
import { useAcpStore } from "./store";

const base = (p: string) => p.replace(/\\/g, "/").split("/").pop() ?? p;
const dir = (p: string) => p.replace(/\\/g, "/").split("/").slice(-3, -1).join("/");

function Stat({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="shrink-0 font-mono text-[10.5px] tabular-nums">
      <span className="text-emerald-600 dark:text-emerald-400">+{added}</span> <span className="text-rose-600 dark:text-rose-400">−{removed}</span>
    </span>
  );
}

function showDiff(c: FileChange) {
  openCompare({
    title: `${base(c.path)} — changes by the agent`,
    originalLabel: c.original === null ? "(new file)" : "before",
    modifiedLabel: "now",
    original: c.original ?? "",
    modified: c.current,
    languageHint: c.path,
  });
}

/** Above the composer: what the agent changed in this chat, to review, undo or keep. */
export function ChangesBar() {
  const all = useAcpStore((s) => s.changes);
  const status = useAcpStore((s) => s.status);
  const undoChange = useAcpStore((s) => s.undoChange);
  const undoAll = useAcpStore((s) => s.undoAllChanges);
  const keep = useAcpStore((s) => s.keepChanges);
  const [open, setOpen] = useState(false);
  const changes = effective(all);
  if (changes.length === 0) return null;
  const t = totals(changes);
  const busy = status === "working";
  const run = async (what: () => Promise<void>, done: string) => {
    try {
      await what();
      toast.success(done);
    } catch (e) {
      toast.error(`Couldn't undo: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return (
    <div className="mx-2 mb-2 overflow-hidden rounded-xl border border-border/60 bg-card/70" data-acp-changes>
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11.5px]" aria-expanded={open}>
          <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowUp01Icon} size={12} className="shrink-0 text-muted-foreground" />
          <span className="truncate font-medium">
            {t.files} {t.files === 1 ? "file" : "files"} changed
          </span>
          <Stat added={t.added} removed={t.removed} />
        </button>
        <button
          type="button"
          disabled={busy}
          title={busy ? "Wait for the agent to finish" : "Put every file back as it was before this chat"}
          onClick={async () => {
            if (await confirmPick(`Undo the agent's changes to ${t.files} ${t.files === 1 ? "file" : "files"}?`, "Undo all changes", "Files it created are deleted"))
              await run(undoAll, "Changes undone");
          }}
          className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
        >
          Undo all
        </button>
        <button type="button" onClick={keep} title="Keep the changes and stop tracking them" className="shrink-0 rounded-md bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/20">
          Keep
        </button>
      </div>
      {open && (
        <div className="max-h-48 overflow-y-auto border-t border-border/50 py-1">
          {changes.map((c) => {
            const s = changeStats(c);
            return (
              <div key={c.path} className="group flex items-center gap-2 px-2.5 py-1 text-[11.5px] hover:bg-muted/40" data-acp-change={c.path}>
                <button type="button" onClick={() => showDiff(c)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left" title={c.path}>
                  <span className="truncate">{base(c.path)}</span>
                  {c.original === null && <span className="shrink-0 rounded bg-emerald-500/15 px-1 text-[9.5px] text-emerald-600 dark:text-emerald-400">new</span>}
                  <span className="truncate font-mono text-[10px] text-muted-foreground">{dir(c.path)}</span>
                </button>
                <Stat added={s.added} removed={s.removed} />
                <button type="button" title="Show the diff" onClick={() => showDiff(c)} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground">
                  <HugeiconsIcon icon={GitCompareIcon} size={12} />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  title={c.original === null ? "Delete this new file" : "Undo the changes to this file"}
                  onClick={() => void run(() => undoChange(c.path), `${base(c.path)} restored`)}
                  className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-rose-500 disabled:opacity-50"
                >
                  <HugeiconsIcon icon={Undo02Icon} size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
