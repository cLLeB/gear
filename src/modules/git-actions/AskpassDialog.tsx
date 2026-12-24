import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { answerAskpass, type AskpassQuestion, describeAskpass, listenForAskpass, useAskpass } from "./askpass";

/** Asks what git or ssh would have asked on a terminal. */
export function AskpassDialog() {
  const question = useAskpass((s) => s.open[0]);
  useEffect(listenForAskpass, []);
  return question ? <Ask key={question.id} q={question} /> : null;
}

function Ask({ q }: { q: AskpassQuestion }) {
  const [text, setText] = useState("");
  const [keep, setKeep] = useState(false);
  const about = describeAskpass(q);
  const send = () => answerAskpass(q.id, q.kind === "confirm" ? "yes" : text, keep);
  return (
    <Dialog open onOpenChange={(open) => !open && answerAskpass(q.id, null)}>
      <DialogContent className="sm:max-w-sm" data-askpass={q.kind}>
        <DialogHeader>
          <DialogTitle>{about.title}</DialogTitle>
          <DialogDescription className="whitespace-pre-wrap [overflow-wrap:anywhere]">{about.detail}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          {q.again && <p className="text-xs text-destructive">That wasn't accepted. Try again.</p>}
          {q.kind !== "confirm" && (
            <Input autoFocus type={q.kind === "secret" ? "password" : "text"} value={text} onChange={(e) => setText(e.target.value)} placeholder={about.field} aria-label={about.field} autoComplete="off" spellCheck={false} />
          )}
          {about.hint && <p className="text-xs text-muted-foreground">{about.hint}</p>}
          {q.kind === "secret" && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={keep} onCheckedChange={(v) => setKeep(v === true)} />
              Remember until Gear closes (kept in memory only)
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => answerAskpass(q.id, null)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={q.kind !== "confirm" && !text}>
              {q.kind === "confirm" ? "Connect" : "Continue"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
