import { useChat, type UIMessage } from "@ai-sdk/react";
import { useEffect, useMemo, useState } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { getModel, type ModelId, providerNeedsKey, useModels } from "../config";
import { chatOf, closeCompare, inGroup, MAX_MODELS, outcome, startCompare, takeRun, useCompareRuns } from "../lib/compareRuns";
import type { SessionMeta } from "../lib/sessions";
import { reviewCopy } from "../lib/worktreeAgent";
import { useChatStore } from "../store/chatStore";
import { useRuns } from "../store/runsStore";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { summary, useChanges } from "./AgentsMenu";
import { showRun } from "./BackgroundRuns";

export function CompareRunsDialog() {
  const { ask, group } = useCompareRuns();
  return (
    <Dialog open={!!ask || !!group} onOpenChange={(o) => !o && closeCompare()}>
      <DialogContent className={cn("flex max-h-[88vh] flex-col gap-3", group ? "h-[88vh] w-[94vw] max-w-none sm:max-w-none" : "sm:max-w-md")} data-ai-compare>
        {ask ? <Choose task={ask.task} parts={ask.parts} /> : group ? <Results group={group} /> : <DialogTitle>Compare</DialogTitle>}
      </DialogContent>
    </Dialog>
  );
}

function Choose({ task, parts }: { task: string; parts: UIMessage["parts"] }) {
  const models = useModels();
  const keys = useChatStore((s) => s.apiKeys);
  const selected = useChatStore((s) => s.selectedModelId);
  const favorites = usePreferencesStore((s) => s.favoriteModelIds);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<ModelId[]>([selected]);
  const [copies, setCopies] = useState(true);
  const [starting, setStarting] = useState(false);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models.filter((m) => (providerNeedsKey(m.provider) ? !!keys[m.provider] : m.id === selected || favorites.includes(m.id)) && (q ? `${m.label} ${m.id}`.toLowerCase().includes(q) : m.featured || favorites.includes(m.id) || m.id === selected || picked.includes(m.id)));
  }, [models, keys, selected, favorites, search, picked]);
  const toggle = (id: ModelId) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < MAX_MODELS ? [...p, id] : p));
  return (
    <>
      <DialogTitle className="text-[15px]">Give this to several models</DialogTitle>
      <DialogDescription className="line-clamp-3 text-[12px]">{task}</DialogDescription>
      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search models" aria-label="Search models" className="rounded-lg border border-border/60 bg-transparent px-2.5 py-1.5 text-[12px] outline-none focus:border-primary/50" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.map((m) => (
          <label key={m.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-[12px] hover:bg-accent">
            <input type="checkbox" checked={picked.includes(m.id)} disabled={!picked.includes(m.id) && picked.length >= MAX_MODELS} onChange={() => toggle(m.id)} className="accent-primary" />
            <span className="min-w-0 flex-1 truncate">{m.label}</span>
            <span className="truncate text-[10.5px] text-muted-foreground">{m.pricing ? `$${m.pricing.input} / $${m.pricing.output}` : ""}</span>
          </label>
        ))}
        {!rows.length && <p className="px-1.5 py-2 text-[12px] text-muted-foreground">No model matches. Models of providers you have connected are listed here.</p>}
      </div>
      <label className="flex cursor-pointer items-start gap-2 text-[12px]">
        <input type="checkbox" checked={copies} onChange={(e) => setCopies(e.target.checked)} className="mt-0.5 accent-primary" />
        <span>
          Let each change files in its own copy of the project
          <span className="block text-[10.5px] text-muted-foreground">Needs a git repository. Without it they only read and answer.</span>
        </span>
      </label>
      <div className="flex items-center justify-end gap-2">
        <span className="flex-1 text-[11px] text-muted-foreground">Up to {MAX_MODELS}. Each one costs what it costs alone.</span>
        <Button
          size="sm"
          disabled={picked.length < 2 || starting}
          onClick={() => {
            setStarting(true);
            void startCompare({ parts, task, models: picked, copies }).finally(() => setStarting(false));
          }}
          data-ai-compare-start
        >
          {starting ? "Starting…" : `Start ${picked.length}`}
        </Button>
      </div>
    </>
  );
}

function Results({ group }: { group: string }) {
  const sessions = useChatStore((s) => s.sessions);
  const runs = useMemo(() => inGroup(group).sort((a, b) => a.createdAt - b.createdAt), [group, sessions]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void Promise.all(inGroup(group).map((s) => useChatStore.getState().ensureLoaded(s.id))).then(() => setReady(true));
  }, [group]);
  return (
    <>
      <DialogTitle className="truncate pr-8 text-[15px]">{runs[0]?.title.replace(/^[^:]*:\s*/, "") ?? "Compare"}</DialogTitle>
      <DialogDescription className="sr-only">The answers side by side</DialogDescription>
      <div className="grid min-h-0 flex-1 auto-cols-[minmax(280px,1fr)] grid-flow-col gap-3 overflow-x-auto">{ready && runs.map((s) => <Column key={s.id} session={s} />)}</div>
    </>
  );
}

function Column({ session: s }: { session: SessionMeta }) {
  const { messages, status } = useChat<UIMessage>({ chat: chatOf(s.id) });
  const run = useRuns((x) => x.runs[s.id]);
  const waiting = run?.state === "waiting";
  const busy = status === "submitted" || status === "streaming";
  const changes = useChanges(s.id, busy ? "working" : "idle", s.copy?.base);
  const { text, tools } = outcome(messages);
  return (
    <section className="flex min-h-0 flex-col rounded-xl border border-border/60 bg-card/50" data-ai-compare-run={busy ? "working" : (run?.state ?? "idle")}>
      <header className="flex items-center gap-2 border-b border-border/50 px-3 py-2 text-[12px]">
        <span className="min-w-0 flex-1 truncate font-medium">{getModel(s.modelId ?? "").label}</span>
        {busy && !waiting && <Spinner className="size-3" />}
        <span className="shrink-0 text-[10.5px] text-muted-foreground">
          {[waiting ? "needs you" : busy ? (run?.step ?? "working") : status === "error" ? "failed" : "done", tools > 0 && `${tools} step${tools === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
        </span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 text-[12px]">{text ? <MessageResponse streaming={busy}>{text}</MessageResponse> : <span className="text-muted-foreground">{busy ? "Working…" : (run?.error ?? (waiting ? "It asks for your OK in its chat." : "No answer"))}</span>}</div>
      <footer className="flex flex-wrap items-center gap-1.5 border-t border-border/50 px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-[10.5px] text-muted-foreground">{s.copy && changes ? summary(changes) : ""}</span>
        {!!changes?.length && (
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => void reviewCopy(s.id)}>
            Changes
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[11px]"
          onClick={() => {
            closeCompare();
            showRun(s.id);
          }}
        >
          Open chat
        </Button>
        <Button size="sm" className="h-6 px-2 text-[11px]" disabled={busy || waiting || (!!s.copy && !changes?.length)} title={s.copy ? "Bring its changes into the project" : "Go on with this one"} onClick={() => void takeRun(s.id)}>
          Use this one
        </Button>
      </footer>
    </section>
  );
}
