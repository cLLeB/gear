import { Add01Icon, ArrowDown01Icon, Delete02Icon, Loading03Icon, Search01Icon, SmartPhone01Icon, StopIcon, TerminalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { agentDef } from "./agents";
import { engineLabel } from "./EngineSwitcher";
import { openChatLibrary } from "../library/ChatLibrary";
import { relativeTime } from "./history";
import { type OtherChat, useAcpStore } from "./store";

/** A chat working on its own: still at it, or waiting on the user. */
function OtherState({ other }: { other: OtherChat }) {
  return other.state === "waiting" ? (
    <span className="flex items-center gap-1 text-amber-500" data-ai-other-state="waiting">
      <span className="size-1.5 rounded-full bg-amber-500" />
      Needs you
    </span>
  ) : (
    <span className="flex items-center gap-1 text-sky-500" data-ai-other-state="working">
      <HugeiconsIcon icon={Loading03Icon} size={10} className="animate-spin" />
      Working
    </span>
  );
}

/** New chat, and the saved conversations with the subscription agents. */
export function AgentHistoryPicker() {
  const history = useAcpStore((s) => s.history);
  const viewing = useAcpStore((s) => s.viewing);
  const items = useAcpStore((s) => s.items);
  const newChat = useAcpStore((s) => s.newChat);
  const openSaved = useAcpStore((s) => s.openSaved);
  const deleteSaved = useAcpStore((s) => s.deleteSaved);
  const stopOther = useAcpStore((s) => s.stopOther);
  const others = useAcpStore((s) => s.others);
  const engine = useAcpStore((s) => s.engine);
  const toTerminal = useAcpStore((s) => s.toTerminal);
  const remote = useAcpStore((s) => s.remote);
  const remoteControl = useAcpStore((s) => s.remoteControl);
  const said = viewing ? !!history.find((c) => c.id === viewing)?.sessionId : items.some((i) => i.kind === "user");
  const resumable = engine !== "gear" && !!agentDef(engine).resume && said;
  const waiting = others.some((o) => o.state === "waiting");
  const current = viewing ? history.find((c) => c.id === viewing)?.title : items.some((i) => i.kind === "user") ? "Current chat" : "New chat";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="flex min-w-0 max-w-44 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground" title="Chats" data-ai-history>
          <span className="truncate">{current}</span>
          {others.length > 0 && (
            <span className={waiting ? "flex shrink-0 items-center gap-1 text-amber-500" : "flex shrink-0 items-center gap-1 text-sky-500"} title={`${others.length} other ${others.length === 1 ? "chat" : "chats"} working${waiting ? ", one needs you" : ""}`} data-ai-others={others.length}>
              {waiting ? <span className="size-1.5 rounded-full bg-amber-500" /> : <HugeiconsIcon icon={Loading03Icon} size={10} className="animate-spin" />}
              {others.length}
            </span>
          )}
          <HugeiconsIcon icon={ArrowDown01Icon} size={11} className="shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuItem onSelect={() => void newChat()} className="gap-2 text-[12px]">
          <HugeiconsIcon icon={Add01Icon} size={13} />
          New chat
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={openChatLibrary} className="gap-2 text-[12px]" data-open-library>
          <HugeiconsIcon icon={Search01Icon} size={13} />
          Search all chats…
        </DropdownMenuItem>
        {resumable && (
          <DropdownMenuItem onSelect={() => void toTerminal()} className="gap-2 text-[12px]" data-ai-to-terminal>
            <HugeiconsIcon icon={TerminalIcon} size={13} />
            Continue in the terminal
          </DropdownMenuItem>
        )}
        {engine === "claude" && !viewing && (
          <DropdownMenuItem onSelect={() => void remoteControl(!remote)} className="gap-2 text-[12px]" data-ai-remote>
            <HugeiconsIcon icon={SmartPhone01Icon} size={13} />
            {remote ? "Stop carrying it on from your phone" : "Continue on your phone"}
          </DropdownMenuItem>
        )}
        {history.length > 0 && <DropdownMenuSeparator />}
        {history.length > 0 && <DropdownMenuLabel className="text-[10.5px] font-normal text-muted-foreground">Earlier chats</DropdownMenuLabel>}
        <div className="max-h-80 overflow-y-auto">
          {history.map((c) => {
            const other = others.find((o) => o.id === c.id);
            return (
              <DropdownMenuItem key={c.id} onSelect={() => void openSaved(c.id)} className="group gap-2 text-[12px]" data-ai-history-item>
                <div className="min-w-0 flex-1">
                  <div className={c.id === viewing ? "truncate font-medium text-primary" : "truncate"}>{c.title}</div>
                  <div className="flex items-center gap-1 truncate text-[10.5px] text-muted-foreground">
                    {engineLabel(c.agent)} · {other ? <OtherState other={other} /> : relativeTime(c.updatedAt)}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={other ? "Stop it" : "Delete this chat"}
                  title={other ? "Stop it" : undefined}
                  className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 hover:text-red-500 group-hover:opacity-100"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    if (other) stopOther(c.id);
                    else deleteSaved(c.id);
                  }}
                  data-ai-history-stop={other ? "" : undefined}
                >
                  <HugeiconsIcon icon={other ? StopIcon : Delete02Icon} size={12} />
                </button>
              </DropdownMenuItem>
            );
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Above a saved conversation: it is read-only, and writing starts a new one. */
export function ViewingBanner() {
  const viewing = useAcpStore((s) => s.viewing);
  const history = useAcpStore((s) => s.history);
  const newChat = useAcpStore((s) => s.newChat);
  const saved = viewing ? history.find((c) => c.id === viewing) : null;
  if (!saved) return null;
  return (
    <div className="flex items-center gap-2 border-b border-border/50 bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground" data-ai-viewing>
      <span className="min-w-0 flex-1 truncate">
        {saved.inTerminal
          ? `Carried on in the terminal — sending here picks it up with what was said there`
          : `Earlier chat with ${engineLabel(saved.agent)} · ${relativeTime(saved.updatedAt)} — ${saved.sessionId ? "sending continues it" : "sending starts a new chat"}`}
      </span>
      <button type="button" onClick={() => void newChat()} className="shrink-0 rounded-md px-1.5 py-0.5 font-medium text-foreground hover:bg-muted">
        New chat
      </button>
    </div>
  );
}
