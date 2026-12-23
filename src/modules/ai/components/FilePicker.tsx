import { PopoverContent } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { fileIconUrl } from "@/modules/explorer/lib/iconResolver";
import { Alert02Icon, BookOpen01Icon, Folder01Icon, FunctionIcon, GitBranchIcon, GitCommitIcon, GitCompareIcon, Globe02Icon, Message01Icon, PlayIcon, Plug01Icon, TerminalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ComponentProps, useEffect, useRef } from "react";
import type { Mention } from "../lib/mentions";

export type PickerEntry = { kind: "file"; path: string } | { kind: "mention"; mention: Mention };

const MENTION_ICON: Record<Mention["icon"], ComponentProps<typeof HugeiconsIcon>["icon"]> = {
  terminal: TerminalIcon,
  run: PlayIcon,
  problems: Alert02Icon,
  changes: GitCompareIcon,
  branch: GitBranchIcon,
  folder: Folder01Icon,
  web: Globe02Icon,
  server: Plug01Icon,
  symbol: FunctionIcon,
  docs: BookOpen01Icon,
  chat: Message01Icon,
  commit: GitCommitIcon,
};

type Props = {
  entries: readonly PickerEntry[];
  activeIndex: number;
  indexing: boolean;
  looking?: boolean;
  truncated: boolean;
  hasWorkspace: boolean;
  onPick: (entry: PickerEntry) => void;
  onHover: (index: number) => void;
};

export function FilePickerContent({
  entries,
  activeIndex,
  indexing,
  looking,
  truncated,
  hasWorkspace,
  onPick,
  onHover,
}: Props) {
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = itemRefs.current[activeIndex];
    if (!el) return;
    el.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  return (
    <PopoverContent
      side="top"
      align="start"
      sideOffset={6}
      onOpenAutoFocus={(e) => e.preventDefault()}
      onCloseAutoFocus={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      className="w-80 overflow-hidden rounded-lg border border-border/60 bg-popover/95 p-0 shadow-xl backdrop-blur-xl"
    >
      <div className="border-b border-border/60 px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground/70">
        Attach
      </div>
      {!hasWorkspace && entries.length === 0 ? (
        <div className="px-3 py-3 text-[11px] text-muted-foreground">
          No workspace open
        </div>
      ) : (indexing || looking) && entries.length === 0 ? (
        <div className="flex items-center gap-2 px-3 py-3 text-[11px] text-muted-foreground">
          <Spinner className="size-3" />
          <span>{indexing ? "Indexing workspace…" : "Looking…"}</span>
        </div>
      ) : entries.length === 0 ? (
        <div className="px-3 py-3 text-[11px] text-muted-foreground">
          Nothing matches
        </div>
      ) : (
        <>
          <div ref={listRef} className="max-h-64 overflow-y-auto py-1">
            {entries.map((entry, idx) => {
              if (entry.kind === "mention") {
                const m = entry.mention;
                return (
                  <button
                    key={m.id}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    onClick={() => onPick(entry)}
                    onMouseEnter={() => onHover(idx)}
                    className={cn("flex w-full items-center gap-2 px-2 py-1.5 text-left text-[12px]", idx === activeIndex ? "bg-accent" : "hover:bg-accent/60")}
                    data-mention={m.id}
                  >
                    <HugeiconsIcon icon={MENTION_ICON[m.icon]} size={14} className="mx-px shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                      <span className="truncate font-medium">{m.label}</span>
                      <span className="truncate text-[10.5px] text-muted-foreground">{m.detail}</span>
                    </span>
                  </button>
                );
              }
              const { path } = entry;
              const slash = path.lastIndexOf("/");
              const name = slash === -1 ? path : path.slice(slash + 1);
              const dir = slash === -1 ? "" : path.slice(0, slash);
              return (
                <button
                  key={path}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  onClick={() => onPick(entry)}
                  onMouseEnter={() => onHover(idx)}
                  className={cn(
                    "flex w-full items-center gap-2 px-2 py-1.5 text-left text-[12px]",
                    idx === activeIndex ? "bg-accent" : "hover:bg-accent/60",
                  )}
                >
                  <img
                    src={fileIconUrl(name)}
                    alt=""
                    className="size-4 shrink-0"
                  />
                  <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                    <span className="truncate font-medium">{name}</span>
                    {dir && (
                      <span className="truncate text-[10.5px] text-muted-foreground">
                        {dir}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          {truncated && (
            <div className="border-t border-border/60 px-2.5 py-1.5 text-[10px] text-muted-foreground">
              Workspace is large - refine your query to narrow results.
            </div>
          )}
        </>
      )}
    </PopoverContent>
  );
}
