import { Add01Icon, ArrowDown01Icon, Delete02Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { engineLabel } from "./EngineSwitcher";
import { openChatLibrary } from "../library/ChatLibrary";
import { relativeTime } from "./history";
import { useAcpStore } from "./store";

/** New chat, and the saved conversations with the subscription agents. */
export function AgentHistoryPicker() {
  const history = useAcpStore((s) => s.history);
  const viewing = useAcpStore((s) => s.viewing);
  const items = useAcpStore((s) => s.items);
  const newChat = useAcpStore((s) => s.newChat);
  const openSaved = useAcpStore((s) => s.openSaved);
  const deleteSaved = useAcpStore((s) => s.deleteSaved);
  const current = viewing ? history.find((c) => c.id === viewing)?.title : items.some((i) => i.kind === "user") ? "Current chat" : "New chat";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="flex min-w-0 max-w-44 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground" title="Chats" data-ai-history>
          <span className="truncate">{current}</span>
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
        {history.length > 0 && <DropdownMenuSeparator />}
        {history.length > 0 && <DropdownMenuLabel className="text-[10.5px] font-normal text-muted-foreground">Earlier chats</DropdownMenuLabel>}
        <div className="max-h-80 overflow-y-auto">
          {history.map((c) => (
            <DropdownMenuItem key={c.id} onSelect={() => void openSaved(c.id)} className="group gap-2 text-[12px]" data-ai-history-item>
              <div className="min-w-0 flex-1">
                <div className={c.id === viewing ? "truncate font-medium text-primary" : "truncate"}>{c.title}</div>
                <div className="truncate text-[10.5px] text-muted-foreground">
                  {engineLabel(c.agent)} · {relativeTime(c.updatedAt)}
                </div>
              </div>
              <button
                type="button"
                aria-label="Delete this chat"
                className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 hover:text-red-500 group-hover:opacity-100"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  deleteSaved(c.id);
                }}
              >
                <HugeiconsIcon icon={Delete02Icon} size={12} />
              </button>
            </DropdownMenuItem>
          ))}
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
        Earlier chat with {engineLabel(saved.agent)} · {relativeTime(saved.updatedAt)} — {saved.sessionId ? "sending continues it" : "sending starts a new chat"}
      </span>
      <button type="button" onClick={() => void newChat()} className="shrink-0 rounded-md px-1.5 py-0.5 font-medium text-foreground hover:bg-muted">
        New chat
      </button>
    </div>
  );
}
