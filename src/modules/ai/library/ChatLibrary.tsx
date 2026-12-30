// All chats: search inside them, read, reopen, rename, pin, export, delete,
// or carry one over to another engine.

import { Cancel01Icon, Delete02Icon, Download01Icon, PencilEdit02Icon, PinIcon, PinOffIcon, Search01Icon, Share05Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ComponentProps, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { create } from "zustand";
import { MessageResponse } from "@/components/ai-elements/message";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { AGENTS, type EngineId } from "../acp/agents";
import { engineLabel } from "../acp/EngineSwitcher";
import { relativeTime } from "../acp/history";
import { stopWorkFirst, useAcpStore } from "../acp/store";
import { sendToAi } from "../lib/sendToAi";
import { loadAllMessages } from "../lib/sessions";
import { flushPersist, useChatStore } from "../store/chatStore";
import { asSaved, listTerminalSessions, notInGear, readTerminalSession, type TerminalSession } from "./terminal";
import { type ChatEntry, listChats, searchChats, toMarkdown, type Turn, turnsOfItems, turnsOfMessages } from "./chats";

export const useChatLibrary = create<{ open: boolean }>(() => ({ open: false }));
export const openChatLibrary = () => useChatLibrary.setState({ open: true });

type Icon = ComponentProps<typeof HugeiconsIcon>["icon"];
/** Enough for another agent to pick up from; the end matters most. */
const HANDOFF_CHARS = 60_000;

async function openTerminalSession(s: TerminalSession): Promise<void> {
  try {
    const { turns, cut } = await readTerminalSession(s);
    const saved = asSaved(s, turns, cut);
    const acp = useAcpStore.getState();
    // Another engine stops this one; the same one asks in openSaved.
    if (s.agent !== acp.engine && !(await stopWorkFirst())) return;
    acp.adopt(saved);
    acp.setEngine(s.agent);
    await useAcpStore.getState().openSaved(saved.id);
    useChatStore.getState().openMini();
  } catch (e) {
    toast.error("Couldn't open that session", { description: e instanceof Error ? e.message : String(e) });
  }
}

async function openChat(c: ChatEntry): Promise<void> {
  const acp = useAcpStore.getState();
  const engine = c.kind === "gear" ? "gear" : acp.history.find((h) => h.id === c.id)?.agent;
  if (engine && engine !== acp.engine && !(await stopWorkFirst())) return;
  if (c.kind === "gear") {
    acp.setEngine("gear");
    useChatStore.getState().switchSession(c.id);
  } else {
    const agent = acp.history.find((h) => h.id === c.id)?.agent;
    if (agent) acp.setEngine(agent);
    void useAcpStore.getState().openSaved(c.id);
  }
  useChatStore.getState().openMini();
}

/** Starts a new chat with another engine, the conversation so far attached. */
async function continueWith(engine: EngineId, c: ChatEntry, turns: Turn[]): Promise<void> {
  const text = toMarkdown(c.title, turns, c.engine);
  const body = text.length > HANDOFF_CHARS ? `[…earlier part left out]\n${text.slice(-HANDOFF_CHARS)}` : text;
  const acp = useAcpStore.getState();
  if (engine !== acp.engine && !(await stopWorkFirst())) return;
  acp.setEngine(engine);
  if (engine === "gear") useChatStore.getState().newSession();
  else await useAcpStore.getState().newChat();
  sendToAi({ name: `earlier chat: ${c.title.slice(0, 40)}`, text: body, prompt: "Read the attached conversation and continue from where it stopped." });
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-").slice(0, 60) || "chat"}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export function ChatLibrary() {
  const open = useChatLibrary((s) => s.open);
  return (
    <Dialog open={open} onOpenChange={(o) => useChatLibrary.setState({ open: o })}>
      <DialogContent className="flex h-[min(38rem,85vh)] w-[min(56rem,94vw)] max-w-none flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-none" aria-describedby={undefined} showCloseButton={false} data-chat-library>
        <DialogTitle className="sr-only">Chats</DialogTitle>
        {open && <Library />}
      </DialogContent>
    </Dialog>
  );
}

function Library() {
  const sessions = useChatStore((s) => s.sessions);
  const history = useAcpStore((s) => s.history);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [gearTurns, setGearTurns] = useState<Map<string, Turn[]> | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const [outside, setOutside] = useState<TerminalSession[]>([]);
  // What was read of them so far, by key; null while one loads.
  const [outsideTurns, setOutsideTurns] = useState<ReadonlyMap<string, Turn[] | null>>(new Map());

  useEffect(() => {
    flushPersist();
    void listTerminalSessions().then(setOutside);
    void loadAllMessages().then((all) => setGearTurns(new Map([...all].map(([id, m]) => [`g:${id}`, turnsOfMessages(m)]))));
  }, []);
  const turns = useMemo(() => {
    const m = new Map(gearTurns ?? []);
    for (const h of history) m.set(`a:${h.id}`, turnsOfItems(h.items));
    for (const [k, t] of outsideTurns) if (t) m.set(k, t);
    return m;
  }, [gearTurns, history, outsideTurns]);
  const texts = useMemo(() => new Map([...turns].map(([k, t]) => [k, t.map((x) => x.text).join("\n")])), [turns]);
  const chats = useMemo(() => listChats(sessions, history, engineLabel, notInGear(outside, history)), [sessions, history, outside]);
  const hits = useMemo(() => searchChats(query, chats, (k) => texts.get(k)), [query, chats, texts]);
  const current = hits.find((h) => h.chat.key === picked)?.chat ?? hits[0]?.chat ?? null;
  const shown = current ? (turns.get(current.key) ?? []) : [];

  useEffect(() => {
    if (current?.kind !== "terminal" || outsideTurns.has(current.key)) return;
    const { key, id } = current;
    const s = outside.find((x) => x.id === id);
    if (!s) return;
    setOutsideTurns((m) => new Map(m).set(key, null));
    readTerminalSession(s).then(
      (t) => setOutsideTurns((m) => new Map(m).set(key, t.turns)),
      () => setOutsideTurns((m) => new Map(m).set(key, [])),
    );
  }, [current, outside, outsideTurns]);

  useEffect(() => {
    setRenaming(false);
    setConfirming(false);
    listRef.current?.querySelector("[data-active=true]")?.scrollIntoView({ block: "nearest" });
  }, [current?.key]);

  const close = () => useChatLibrary.setState({ open: false });
  const act = (c: ChatEntry) => {
    const s = c.kind === "terminal" ? outside.find((x) => x.id === c.id) : undefined;
    if (s) void openTerminalSession(s);
    else void openChat(c);
    close();
  };
  const move = (by: number) => {
    const i = hits.findIndex((h) => h.chat.key === current?.key);
    const next = hits[Math.max(0, Math.min(hits.length - 1, i + by))];
    if (next) setPicked(next.chat.key);
  };
  const rename = (c: ChatEntry, title: string) => {
    setRenaming(false);
    const t = title.trim();
    if (!t || t === c.title) return;
    if (c.kind === "gear") useChatStore.getState().renameSession(c.id, t);
    else useAcpStore.getState().updateSaved(c.id, { title: t, renamed: true });
  };
  const pin = (c: ChatEntry) => (c.kind === "gear" ? useChatStore.getState().pinSession(c.id, !c.pinned) : useAcpStore.getState().updateSaved(c.id, { pinned: !c.pinned }));
  const remove = (c: ChatEntry) => {
    if (!confirming) return setConfirming(true);
    if (c.kind === "gear") useChatStore.getState().deleteSession(c.id);
    else useAcpStore.getState().deleteSaved(c.id);
    setPicked(null);
  };

  return (
    <>
      <div className="flex items-center gap-2 border-b border-border/60 py-2 pr-2.5 pl-4">
        <HugeiconsIcon icon={Search01Icon} size={15} className="shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPicked(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") move(1);
            else if (e.key === "ArrowUp") move(-1);
            else if (e.key === "Enter" && current && !e.nativeEvent.isComposing) act(current);
            else return;
            e.preventDefault();
          }}
          placeholder="Search everything said in your chats"
          className="w-full bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/60"
          data-chat-search
        />
        <Tool icon={Cancel01Icon} label="Close" onClick={close} />
      </div>
      <div className="flex min-h-0 flex-1">
        <div ref={listRef} className="w-2/5 min-w-52 shrink-0 overflow-y-auto border-r border-border/60 p-1.5">
          {hits.length === 0 && <p className="px-2 py-6 text-center text-[11.5px] text-muted-foreground">{chats.length ? "No chat says that." : "No chats yet."}</p>}
          {hits.map(({ chat: c, snippet }) => (
            <button
              key={c.key}
              type="button"
              data-active={c.key === current?.key}
              data-chat-hit
              onClick={() => setPicked(c.key)}
              onDoubleClick={() => act(c)}
              className={cn("flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-muted/60", c.key === current?.key && "bg-accent")}
            >
              <span className="flex items-center gap-1 text-[12px]">
                {c.pinned && <HugeiconsIcon icon={PinIcon} size={11} className="shrink-0 text-primary" />}
                <span className="truncate">{c.title}</span>
              </span>
              {snippet && <span className="line-clamp-2 text-[10.5px] leading-snug text-foreground/70">{snippet}</span>}
              <span className="truncate text-[10.5px] text-muted-foreground">{[c.engine, c.folder, relativeTime(c.updatedAt)].filter(Boolean).join(" · ")}</span>
            </button>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          {current && (
            <>
              <div className="flex items-center gap-1 border-b border-border/60 px-3 py-1.5">
                {renaming ? (
                  <Input
                    autoFocus
                    defaultValue={current.title}
                    onBlur={(e) => rename(current, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") rename(current, e.currentTarget.value);
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        e.preventDefault();
                        setRenaming(false);
                      }
                    }}
                    className="h-7 flex-1 text-[12px]"
                    aria-label="Chat name"
                  />
                ) : (
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{current.title}</span>
                )}
                {current.kind !== "terminal" && (
                  <>
                    <Tool icon={PencilEdit02Icon} label="Rename" onClick={() => setRenaming(true)} />
                    <Tool icon={current.pinned ? PinOffIcon : PinIcon} label={current.pinned ? "Unpin" : "Pin to the top"} onClick={() => pin(current)} />
                  </>
                )}
                <Tool icon={Download01Icon} label="Save as Markdown" onClick={() => download(current.title, toMarkdown(current.title, shown, current.engine))} />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" title="Continue with another engine" aria-label="Continue with another engine" className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" data-chat-handoff>
                      <HugeiconsIcon icon={Share05Icon} size={13} />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuLabel className="text-[10.5px] font-normal text-muted-foreground">Continue in a new chat with</DropdownMenuLabel>
                    {(["gear", ...AGENTS.map((a) => a.id)] as EngineId[]).map((e) => (
                      <DropdownMenuItem
                        key={e}
                        className="text-[12px]"
                        data-handoff-to={e}
                        onSelect={() => {
                          void continueWith(e, current, shown);
                          close();
                        }}
                      >
                        {engineLabel(e)}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                {current.kind !== "terminal" && <button
                  type="button"
                  title="Delete this chat"
                  aria-label="Delete this chat"
                  onClick={() => remove(current)}
                  onBlur={() => setConfirming(false)}
                  className={cn("flex items-center gap-1 rounded-md p-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-red-500", confirming && "bg-red-500/10 text-red-500")}
                >
                  <HugeiconsIcon icon={Delete02Icon} size={13} />
                  {confirming && "Delete for good?"}
                </button>}
                <button type="button" onClick={() => act(current)} className="ml-1 rounded-lg bg-primary px-2.5 py-1 text-[11.5px] font-medium text-primary-foreground hover:bg-primary/90">
                  {current.kind === "terminal" ? "Continue here" : "Open"}
                </button>
              </div>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-[12.5px]" key={current.key}>
                {((current.kind === "gear" && !gearTurns) || (current.kind === "terminal" && !outsideTurns.get(current.key))) && <p className="text-muted-foreground">Loading…</p>}
                {shown.slice(-60).map((t, i) => (
                  <div key={i}>
                    <div className="mb-0.5 text-[10.5px] text-muted-foreground">{t.who === "you" ? "You" : current.engine}</div>
                    {t.who === "you" ? <div className="whitespace-pre-wrap leading-relaxed">{t.text}</div> : <MessageResponse>{t.text}</MessageResponse>}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function Tool({ icon, label, onClick }: { icon: Icon; label: string; onClick: () => void }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
      <HugeiconsIcon icon={icon} size={13} />
    </button>
  );
}
