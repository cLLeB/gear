import { useRewindStore } from "@/modules/rewind";
import {
  Cancel01Icon,
  Notification03Icon,
  CheckmarkCircle01Icon,
  Clock01Icon,
  ComputerTerminal02Icon,
  GitCompareIcon,
  Globe02Icon,
  IncognitoIcon,
  Message02Icon,
  MoreHorizontalIcon,
  PlayIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { AgentIcon } from "@/modules/agents/lib/agentIcon";
import { fileIconUrl } from "@/modules/explorer/lib/iconResolver";
import {
  leafIds,
  ptyIdForLeaf,
  tabAgentStatus,
  useAgentActivityStore,
} from "@/modules/terminal";
import type { AgentLaunchRequest } from "@/modules/agents/lib/launcher";
import { ProgressRing, useTabAttention, useTabProgress } from "@/modules/terminal/features/ProgressRing";
import { computeCloseTargets, tabsToRight } from "./lib/closeTargets";
import { NewTabMenu } from "./NewTabMenu";
import { labelFor } from "./lib/tabLabel";
import type { Tab } from "./lib/useTabs";

type ShellProfile = { name: string; path: string };
import type { SplitView } from "./lib/splitView";
import { isMarkdownFile, previewBeside } from "@/modules/markdown/actions";
import { openToSide } from "./splitActions";
import { TAB_MIME } from "./tabDrag";

type Props = {
  tabs: Tab[];
  activeId: number;
  onSelect: (id: number) => void;
  onNew: (shellPath?: string) => void;
  onNewPrivate: () => void;
  onNewBlocks: (shellPath?: string) => void;
  onNewPreview: () => void;
  onNewEditor: () => void;
  onNewGitGraph: () => void;
  /** Open N terminal panes in a new tab, each running the agent's command. */
  onLaunchAgents: (request: AgentLaunchRequest) => void;
  onClose: (id: number) => void;
  /** Pin (promote) a preview tab to persistent on double-click. */
  onPin: (id: number) => void;
  /** Set a terminal tab's custom label; empty string resets to default. */
  onRename: (id: number, title: string) => void;
  onReorder?: (fromId: number, toId: number) => void;
  onCloseOthers?: (id: number) => void;
  /** Bulk close from the overflow menu (Close Others / Saved / All). */
  onCloseTabs?: (ids: number[]) => void;
  /** Run the active editor tab's file. Omitted hides the run control. */
  onRun?: () => void;
  /** Name of the config that would run the active file; null when none does. */
  runLabel?: string | null;
  /** The two tabs on screen, when the workspace is split. */
  split?: SplitView | null;
  compact?: boolean;
};

export function TabBar({
  tabs,
  activeId,
  onSelect,
  onNew,
  onNewPrivate,
  onNewBlocks,
  onNewPreview,
  onNewEditor,
  onNewGitGraph,
  onLaunchAgents,
  onClose,
  onPin,
  onRename,
  onReorder,
  onCloseOthers,
  onCloseTabs,
  onRun,
  runLabel,
  split,
  compact,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragIdRef = useRef<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [shells, setShells] = useState<ShellProfile[]>([]);

  useEffect(() => {
    invoke<ShellProfile[]>("pty_list_shells")
      .then(setShells)
      .catch(() => setShells([]));
  }, []);

  // Horizontal wheel scroll without holding shift.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      if (el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Fade the edge that has more tabs beyond it, so a cut-off tab reads as "scroll".
  const [fade, setFade] = useState({ left: false, right: false });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 2;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setFade((f) => (f.left === left && f.right === right ? f : { left, right }));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [tabs.length]);

  // Keep the active tab visible after selection / open.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>(`[data-tab-id="${activeId}"]`);
    active?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, tabs.length]);

  const {
    others: otherIds,
    saved: savedIds,
    all: allIds,
  } = computeCloseTargets(tabs, activeId);

  // The run control only concerns editor tabs; a terminal tab has nothing to
  // run. Shown-but-disabled on an unsupported file so the absence is explained.
  const activeTab = tabs.find((t) => t.id === activeId);
  const isEditor = activeTab?.kind === "editor";
  const runnable = Boolean(runLabel);

  return (
    <div className="flex min-w-0 shrink items-center gap-0.5">
      <div
        ref={scrollRef}
        style={
          fade.left || fade.right
            ? {
                maskImage: `linear-gradient(to right, ${fade.left ? "transparent, black 28px" : "black"}, ${fade.right ? "black calc(100% - 28px), transparent" : "black"})`,
              }
            : undefined
        }
        className="min-w-0 shrink overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <Tabs
          value={String(activeId)}
          onValueChange={(v) => onSelect(Number(v))}
        >
          <TabsList className="h-7 w-max gap-0.5 bg-transparent p-0">
            {tabs.map((t) => {
              const isPreview =
                (t.kind === "editor" || t.kind === "git-diff") && t.preview;
              const isDragTarget =
                dragOverId === t.id && dragIdRef.current !== t.id;

              // While renaming, render a non-button cell so the <input> is not
              // nested inside the trigger <button> (invalid HTML, and WebKit
              // blocks focus/selection on inputs inside buttons).
              if (editingId === t.id && t.kind === "terminal") {
                return (
                  <div
                    key={t.id}
                    data-tab-id={t.id}
                    className={cn(
                      "flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-accent text-xs text-foreground",
                      compact ? "px-1.5" : "px-2",
                    )}
                  >
                    <TabIcon tab={t} />
                    <TabRenameInput
                      initial={labelFor(t)}
                      onCommit={(value) => {
                        onRename(t.id, value);
                        setEditingId(null);
                      }}
                      onCancel={() => setEditingId(null)}
                    />
                  </div>
                );
              }

              return (
                <ContextMenu key={t.id}>
                  <ContextMenuTrigger asChild>
                    <TabsTrigger
                      value={String(t.id)}
                      data-tab-id={t.id}
                      draggable={!!onReorder}
                      onDoubleClick={() => isPreview && onPin(t.id)}
                      onAuxClick={(e) => {
                        if (e.button === 1 && tabs.length > 1) {
                          e.preventDefault();
                          e.stopPropagation();
                          onClose(t.id);
                        }
                      }}
                      onMouseDown={(e) => {
                        if (e.button === 1) e.preventDefault();
                        if (onReorder) e.stopPropagation();
                      }}
                      onPointerDown={(e) => {
                        if (onReorder) e.stopPropagation();
                      }}
                      onDragStart={(e) => {
                        dragIdRef.current = t.id;
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData(TAB_MIME, String(t.id));
                      }}
                      onDragOver={(e) => {
                        if (
                          dragIdRef.current === null ||
                          dragIdRef.current === t.id
                        )
                          return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        setDragOverId(t.id);
                      }}
                      onDragLeave={() => {
                        setDragOverId((prev) => (prev === t.id ? null : prev));
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const fromId = dragIdRef.current;
                        dragIdRef.current = null;
                        setDragOverId(null);
                        if (fromId !== null && fromId !== t.id)
                          onReorder?.(fromId, t.id);
                      }}
                      onDragEnd={() => {
                        dragIdRef.current = null;
                        setDragOverId(null);
                      }}
                      className={cn(
                        "group h-7 shrink-0 gap-1.5 rounded-md text-xs text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground/90 aria-selected:bg-foreground/[0.07] aria-selected:font-medium aria-selected:text-foreground aria-selected:shadow-[inset_0_-1.5px_0_var(--primary)] justify-between",
                        compact
                          ? "px-1.5!"
                          : tabs.length === 1
                            ? "px-2!"
                            : "ps-2! pe-1!",
                        isDragTarget && "ring-1 ring-inset ring-primary/60",
                        // The other half of a split is on screen too.
                        split && t.id !== activeId && (t.id === split.first || t.id === split.second) && "bg-foreground/[0.04] text-foreground/80",
                      )}
                    >
                      <span
                        className={cn(
                          "flex items-center gap-1.5 truncate",
                          compact ? "max-w-48" : "max-w-80",
                        )}
                      >
                        <TabIcon tab={t} />
                        {/* Preview tabs use italic to signal the transient state,
                            matching the visual convention from VSCode. */}
                        <span className={cn("truncate", isPreview && "italic")}>
                          {labelFor(t)}
                        </span>
                        {t.kind === "editor" && t.dirty ? (
                          <span
                            aria-label="Unsaved changes"
                            className="size-1.5 shrink-0 rounded-full bg-foreground/70"
                          />
                        ) : null}
                      </span>
                      {tabs.length > 1 && (
                        <span
                          role="button"
                          aria-label="Close tab"
                          // Stop the press before it reaches the TabsTrigger:
                          // onClick alone is too late, so closing an unfocused
                          // tab would activate it on the way out.
                          onPointerDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onClose(t.id);
                          }}
                          className="rounded p-0.5 opacity-0 transition-opacity hover:bg-accent hover:opacity-100 group-hover:opacity-60"
                        >
                          <HugeiconsIcon
                            icon={Cancel01Icon}
                            size={11}
                            strokeWidth={2}
                          />
                        </span>
                      )}
                    </TabsTrigger>
                  </ContextMenuTrigger>
                  <ContextMenuContent className="min-w-44">
                    <ContextMenuItem
                      onSelect={() => onClose(t.id)}
                      disabled={tabs.length <= 1}
                    >
                      Close tab
                    </ContextMenuItem>
                    {t.kind === "editor" && t.path && !t.path.includes("://") && (
                      <ContextMenuItem onSelect={() => useRewindStore.getState().showFileHistory(t.path)}>
                        File history
                      </ContextMenuItem>
                    )}
                    <ContextMenuSeparator />
                    <ContextMenuItem onSelect={() => openToSide(t.id, "row")} disabled={tabs.length <= 1}>
                      Show side by side
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => openToSide(t.id, "col")} disabled={tabs.length <= 1}>
                      Show below
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      onSelect={() => onCloseOthers?.(t.id)}
                      disabled={tabs.length <= 1}
                    >
                      Close other tabs
                    </ContextMenuItem>
                    <ContextMenuItem
                      onSelect={() => onCloseTabs?.(tabsToRight(tabs, t.id))}
                      disabled={tabsToRight(tabs, t.id).length === 0}
                    >
                      Close tabs to the right
                    </ContextMenuItem>
                    {t.kind === "terminal" && (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuItem onSelect={() => setEditingId(t.id)}>
                          Rename
                        </ContextMenuItem>
                      </>
                    )}
                  </ContextMenuContent>
                </ContextMenu>
              );
            })}
          </TabsList>
        </Tabs>
      </div>
      {onRun && isEditor && (
        <Button
          variant="ghost"
          size="icon"
          disabled={!runnable}
          onClick={onRun}
          aria-label={runLabel ? `Run with ${runLabel}` : "Run file"}
          title={
            runnable
              ? `Run ${runLabel} (F5)`
              : "No run command for this file type"
          }
          className={cn(
            "size-7 shrink-0 rounded-md",
            runnable
              ? "text-emerald-500 hover:bg-accent hover:text-emerald-400"
              : "text-muted-foreground/40",
          )}
        >
          <HugeiconsIcon icon={PlayIcon} size={14} strokeWidth={2} />
        </Button>
      )}
      {activeTab?.kind === "editor" && isMarkdownFile(activeTab.path) && (
        <Button
          variant="ghost"
          size="icon"
          onClick={() => previewBeside(activeTab.path)}
          aria-label="Show the page beside"
          title="Show the page beside, updated as you type"
          className="size-7 shrink-0 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          data-markdown-beside
        >
          <HugeiconsIcon icon={ViewIcon} size={14} strokeWidth={1.75} />
        </Button>
      )}
      <NewTabMenu
        shells={shells}
        onNew={onNew}
        onNewBlocks={onNewBlocks}
        onNewPrivate={onNewPrivate}
        onNewPreview={onNewPreview}
        onNewEditor={onNewEditor}
        onNewGitGraph={onNewGitGraph}
        onLaunchAgents={onLaunchAgents}
      />
      {onCloseTabs && tabs.length > 1 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7 shrink-0 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Close tabs"
            >
              <HugeiconsIcon
                icon={MoreHorizontalIcon}
                size={14}
                strokeWidth={2}
              />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuItem
              onSelect={() => onCloseTabs(otherIds)}
              disabled={otherIds.length === 0}
            >
              <span className="flex-1">Close Others</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => onCloseTabs(savedIds)}
              disabled={savedIds.length === 0}
            >
              <span className="flex-1">Close Saved</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onCloseTabs(allIds)}>
              <span className="flex-1">Close All</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** Live agent phase for a terminal tab, aggregated across its panes.
 * Private terminals are excluded — they shouldn't advertise activity. */
function useTabAgentStatus(tab: Tab) {
  const phases = useAgentActivityStore((s) => s.phases);
  const agents = useAgentActivityStore((s) => s.agents);
  if (tab.kind !== "terminal" || tab.private) {
    return { state: null, agent: null } as const;
  }
  const ptyIds: number[] = [];
  for (const leaf of leafIds(tab.paneTree)) {
    const id = ptyIdForLeaf(leaf);
    if (id !== null) ptyIds.push(id);
  }
  return tabAgentStatus(phases, agents, ptyIds);
}

export function TabIcon({ tab }: { tab: Tab }) {
  // Agent state replaces the tab's normal icon while an agent is running, so
  // the strip shows what needs attention without a second badge element.
  const agentStatus = useTabAgentStatus(tab);
  const progress = useTabProgress(tab.kind === "terminal" && !tab.private ? tab.paneTree : null);
  const rang = useTabAttention(tab.kind === "terminal" ? tab.paneTree : null);
  if (agentStatus.state === "attention") {
    return (
      <HugeiconsIcon
        icon={Message02Icon}
        size={14}
        strokeWidth={2}
        className="shrink-0 text-primary"
      />
    );
  }
  if (agentStatus.state === "finished") {
    return (
      <HugeiconsIcon
        icon={CheckmarkCircle01Icon}
        size={14}
        strokeWidth={2}
        className="shrink-0 text-primary"
      />
    );
  }
  if (
    (agentStatus.state === "working" || agentStatus.state === "idle") &&
    agentStatus.agent
  ) {
    return (
      <AgentIcon agent={agentStatus.agent} size={14} className="shrink-0" />
    );
  }
  if (progress) return <ProgressRing progress={progress} />;
  if (rang) {
    return (
      <HugeiconsIcon
        icon={Notification03Icon}
        size={14}
        strokeWidth={2}
        className="shrink-0 text-amber-500"
        aria-label="Bell rang in this tab"
      />
    );
  }
  if (tab.kind === "editor" || tab.kind === "markdown") {
    const url = fileIconUrl(tab.title);
    return url ? <img src={url} alt="" className="size-3.5 shrink-0" /> : null;
  }
  if (tab.kind === "preview") {
    return (
      <HugeiconsIcon
        icon={Globe02Icon}
        size={14}
        strokeWidth={2}
        className="shrink-0"
      />
    );
  }
  if (tab.kind === "ai-diff") {
    return (
      <HugeiconsIcon
        icon={GitCompareIcon}
        size={14}
        strokeWidth={2}
        className="shrink-0"
      />
    );
  }
  if (tab.kind === "terminal" && tab.private) {
    return (
      <HugeiconsIcon
        icon={IncognitoIcon}
        size={14}
        strokeWidth={2}
        className="shrink-0"
      />
    );
  }
  if (tab.kind === "git-diff" || tab.kind === "git-commit-file") {
    return (
      <HugeiconsIcon
        icon={GitCompareIcon}
        size={14}
        strokeWidth={2}
        className="shrink-0"
      />
    );
  }
  if (tab.kind === "git-history") {
    return (
      <HugeiconsIcon
        icon={Clock01Icon}
        size={14}
        strokeWidth={2}
        className="shrink-0"
      />
    );
  }
  return (
    <HugeiconsIcon
      icon={ComputerTerminal02Icon}
      size={14}
      strokeWidth={2}
      className="shrink-0"
    />
  );
}

function TabRenameInput({
  initial,
  onCommit,
  onCancel,
}: {
  initial: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // Guards against a trailing blur re-resolving an edit that Enter/Escape
  // already finished (Escape must never commit).
  const done = useRef(false);

  useEffect(() => {
    // Focus on the next frame so it runs after the context menu restores focus
    // to its trigger when closing; a synchronous focus would be stolen.
    const raf = requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const finish = (fn: () => void) => {
    if (done.current) return;
    done.current = true;
    fn();
  };

  // explicit = the user pressed Enter, which pins even the unchanged label. A
  // plain blur with no change must not freeze the cwd-derived default into a
  // custom title.
  const commit = (value: string, explicit: boolean) => {
    if (!explicit && value.trim() === initial.trim()) finish(onCancel);
    else finish(() => onCommit(value));
  };

  return (
    <input
      ref={ref}
      defaultValue={initial}
      aria-label="Rename tab"
      className={cn(
        "w-28 min-w-0 rounded-sm bg-background px-1 text-xs text-foreground",
        "outline-none ring-1 ring-border focus:ring-ring",
      )}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit(e.currentTarget.value, true);
        else if (e.key === "Escape") finish(onCancel);
      }}
      onBlur={(e) => {
        // Switching windows/apps blurs the input; keep the edit open instead
        // of resolving it on the way out.
        if (!document.hasFocus()) return;
        commit(e.currentTarget.value, false);
      }}
    />
  );
}
