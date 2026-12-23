import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatTokens } from "../catalog/normalize";
import { getModel } from "../config";
import { contextOf, type ContextPart, useContextDialog } from "../lib/contextParts";

const COLORS = ["bg-sky-500", "bg-violet-500", "bg-amber-500", "bg-emerald-500", "bg-rose-500", "bg-cyan-500", "bg-orange-500", "bg-lime-500", "bg-fuchsia-500", "bg-teal-500"];
const close = () => useContextDialog.setState({ sessionId: null });

/** What fills the model's window in this chat, and how much is left. */
export function ContextDialog() {
  const id = useContextDialog((s) => s.sessionId);
  return (
    <Dialog open={id !== null} onOpenChange={(o) => !o && close()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-md" data-context-dialog>
        <DialogTitle className="text-[15px]">What the AI has in front of it</DialogTitle>
        {id && <Body id={id} />}
      </DialogContent>
    </Dialog>
  );
}

function Body({ id }: { id: string }) {
  const [c, setC] = useState<Awaited<ReturnType<typeof contextOf>> | undefined>();
  useEffect(() => {
    void contextOf(id).then(setC);
  }, [id]);
  if (c === undefined) return <DialogDescription className="text-[12px]">Counting…</DialogDescription>;
  if (c === null) return <DialogDescription className="text-[12px]">Nothing has been sent in this chat since Gear started. Look again after your next message.</DialogDescription>;
  const used = c.parts.reduce((n, p) => n + p.tokens, 0);
  const share = (n: number) => `${((n / c.limit) * 100).toFixed(n / c.limit < 0.1 ? 1 : 0)}%`;
  return (
    <>
      <DialogDescription className="text-[11.5px]">
        About {formatTokens(used)} of {formatTokens(c.limit)} tokens in the latest request to {getModel(c.modelId).label}. When it fills up, Gear summarises the older part by itself.
      </DialogDescription>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={`${share(used)} used`}>
        {c.parts.map((p, i) => (
          <div key={p.name} className={COLORS[i % COLORS.length]} style={{ width: `${(p.tokens / Math.max(c.limit, used)) * 100}%` }} title={p.name} />
        ))}
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto text-[12px]">
        {c.parts.map((p, i) => (
          <Row key={p.name} part={p} color={COLORS[i % COLORS.length]} share={share} />
        ))}
        <li className="flex items-center gap-2 border-t border-border/50 py-1.5 text-muted-foreground">
          <span className="size-2 rounded-full bg-muted" />
          <span className="flex-1">Free</span>
          <span className="font-mono tabular-nums">{formatTokens(Math.max(0, c.limit - used))}</span>
          <span className="w-11 text-right font-mono tabular-nums">{share(Math.max(0, c.limit - used))}</span>
        </li>
      </ul>
      <div className="flex justify-end">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            close();
            void import("../lib/slashCommands").then((m) => m.tryRunSlashCommand("/compact"));
          }}
        >
          Go on from a summary
        </Button>
      </div>
    </>
  );
}

function Row({ part, color, share }: { part: ContextPart; color: string; share: (n: number) => string }) {
  const line = (
    <>
      <span className={`size-2 shrink-0 rounded-full ${color}`} />
      <span className="min-w-0 flex-1 truncate">{part.name}</span>
      <span className="font-mono tabular-nums text-muted-foreground">{formatTokens(part.tokens)}</span>
      <span className="w-11 text-right font-mono tabular-nums">{share(part.tokens)}</span>
    </>
  );
  if (!part.of?.length) return <li className="flex items-center gap-2 py-1.5">{line}</li>;
  return (
    <li>
      <details>
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded py-1.5 hover:bg-muted/50">{line}</summary>
        <ul className="mb-1 ml-4 border-l border-border/50 pl-3 text-[11px] text-muted-foreground">
          {part.of.map((o) => (
            <li key={o.name} className="flex gap-2 py-0.5">
              <span className="min-w-0 flex-1 truncate font-mono">{o.name}</span>
              <span className="font-mono tabular-nums">{formatTokens(o.tokens)}</span>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}
