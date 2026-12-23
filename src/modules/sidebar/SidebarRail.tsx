import { cn } from "@/lib/utils";
import {
  Bug01Icon,
  ContainerIcon,
  PuzzleIcon,
  Search01Icon,
  CloudServerIcon,
  CubeIcon,
  Database01Icon,
  ClockIcon,
  FolderGitTwoIcon,
  FolderTreeIcon,
  MoreHorizontalIcon,
  Settings01Icon,
  SparklesIcon,
  TestTube01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ContextMenu, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useLayoutEffect, useRef, useState } from "react";
import { fitRailViews, loadHiddenViews, saveHiddenViews } from "./railLayout";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { useProblemCounts } from "@/modules/problems/ProblemsPanel";
import type { SidebarViewId } from "./types";

/** Width of the vertical activity rail beside the sidebar (px). */
export const SIDEBAR_RAIL_WIDTH = 44;
/** @deprecated the rail is vertical now; kept for older imports. */
export const SIDEBAR_RAIL_HEIGHT = SIDEBAR_RAIL_WIDTH;

type Props = {
  activeView: SidebarViewId;
  /** Sidebar is expanded (a view panel is visible). */
  sidebarOpen: boolean;
  onSelectView: (view: SidebarViewId) => void;
  changedCount: number;
  /** Paused debug sessions (shown as a badge). */
  debugBadge?: number;
  aiActive: boolean;
  onToggleAi: () => void;
  onToggleRewind: () => void;
  onOpenSettings: () => void;
  sidebarPosition: "left" | "right";
  onToggleSidebarPosition: () => void;
  onHideSidebar?: () => void;
};

type RailButtonProps = {
  label: string;
  icon: Parameters<typeof HugeiconsIcon>[0]["icon"];
  active?: boolean;
  badge?: number;
  /** Which edge the active marker sits on: the window's outer edge. */
  edge: "left" | "right";
  onClick: () => void;
};

function RailButton({ label, icon, active, badge, edge, onClick }: RailButtonProps) {
  const showBadge = !!badge && badge > 0;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
      data-rail-button={label}
      className={cn(
        "group relative flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg outline-none transition-colors duration-150",
        active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
      )}
    >
      {/* Active marker on the outer edge, like the activity bars people know. */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-primary transition-all",
          edge === "left" ? "-left-[4px]" : "-right-[4px]",
          active ? "opacity-100" : "opacity-0",
        )}
      />
      <HugeiconsIcon icon={icon} size={17} strokeWidth={active ? 2.25 : 1.75} className="shrink-0" />
      {showBadge ? (
        <span className="absolute -right-0.5 -top-0.5 inline-flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-primary px-1 text-[8.5px] font-semibold leading-none tabular-nums text-primary-foreground shadow-sm">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
    </button>
  );
}

/**
 * Vertical activity rail on the window's outer edge beside the sidebar:
 * views at the top, AI, Rewind and Settings at the bottom. It stays visible
 * when the sidebar is collapsed, so a view is always one click away.
 */
export function SidebarRail({
  activeView,
  sidebarOpen,
  onSelectView,
  changedCount,
  debugBadge,
  aiActive,
  onToggleAi,
  onToggleRewind,
  onOpenSettings,
  sidebarPosition,
  onToggleSidebarPosition,
  onHideSidebar,
}: Props) {
  const edge = sidebarPosition;
  const problems = useProblemCounts();
  const all: { id: SidebarViewId; label: string; icon: RailButtonProps["icon"]; badge?: number }[] = [
    { id: "explorer", label: "Files", icon: FolderTreeIcon },
    { id: "search", label: "Search", icon: Search01Icon },
    { id: "source-control", label: "Source Control", icon: FolderGitTwoIcon, badge: changedCount },
    { id: "debug", label: "Run and Debug", icon: Bug01Icon, badge: debugBadge },
    { id: "tests", label: "Testing", icon: TestTube01Icon },
    { id: "problems", label: "Problems", icon: AlertCircleIcon, badge: problems.errors },
    { id: "database", label: "Database", icon: Database01Icon },
    { id: "containers", label: "Containers", icon: ContainerIcon },
    { id: "remote", label: "Remote (SSH)", icon: CloudServerIcon },
    { id: "k8s", label: "Kubernetes", icon: CubeIcon },
    { id: "extensions", label: "Extensions", icon: PuzzleIcon },
  ];
  const [hidden, setHidden] = useState<Set<SidebarViewId>>(() => loadHiddenViews());
  const toggleHidden = (id: SidebarViewId) => {
    const next = new Set(hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setHidden(next);
    saveHiddenViews(next);
  };
  // As many views as fit above the tools at the bottom; the rest go in "More".
  const navRef = useRef<HTMLElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  const shown = all.filter((v) => !hidden.has(v.id) || (sidebarOpen && activeView === v.id));
  const { visible, overflow } = fitRailViews(shown, height, 3);
  const overflowActive = overflow.some((v) => sidebarOpen && activeView === v.id);
  const overflowBadge = overflow.reduce((n, v) => n + (v.badge ?? 0), 0);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <nav ref={navRef} aria-label="Views" data-activity-rail={sidebarPosition} className="flex h-full w-11 shrink-0 flex-col items-center gap-1 py-2">
          {visible.map((v) => (
            <RailButton key={v.id} label={v.label} icon={v.icon} edge={edge} badge={v.badge} active={sidebarOpen && activeView === v.id} onClick={() => onSelectView(v.id)} />
          ))}
          {overflow.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="More views"
                  title="More views"
                  data-rail-more
                  className={cn(
                    "relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg outline-none transition-colors",
                    overflowActive ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
                  )}
                >
                  <HugeiconsIcon icon={MoreHorizontalIcon} size={17} strokeWidth={1.75} />
                  {overflowBadge > 0 && <span className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" />}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side={edge === "left" ? "right" : "left"} align="start" className="min-w-48">
                {overflow.map((v) => (
                  <DropdownMenuItem key={v.id} onSelect={() => onSelectView(v.id)} className={cn("gap-2 text-[12.5px]", sidebarOpen && activeView === v.id && "text-primary")}>
                    <HugeiconsIcon icon={v.icon} size={15} strokeWidth={1.75} />
                    <span className="flex-1">{v.label}</span>
                    {v.badge ? <span className="rounded-full bg-primary/15 px-1.5 text-[10px] font-medium text-primary">{v.badge}</span> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <div className="min-h-2 flex-1" />
          <RailButton label="AI agent" icon={SparklesIcon} edge={edge} active={aiActive} onClick={onToggleAi} />
          <RailButton label="Rewind" icon={ClockIcon} edge={edge} onClick={onToggleRewind} />
          <RailButton label="Settings" icon={Settings01Icon} edge={edge} onClick={onOpenSettings} />
        </nav>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-52">
        <ContextMenuLabel className="text-[11px] font-normal text-muted-foreground">Show in the bar</ContextMenuLabel>
        {all.map((v) => (
          <ContextMenuCheckboxItem key={v.id} checked={!hidden.has(v.id)} onCheckedChange={() => toggleHidden(v.id)} onSelect={(e) => e.preventDefault()} className="text-[12.5px]">
            {v.label}
          </ContextMenuCheckboxItem>
        ))}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onToggleSidebarPosition}>Move sidebar to the {sidebarPosition === "left" ? "right" : "left"}</ContextMenuItem>
        {onHideSidebar && sidebarOpen ? <ContextMenuItem onSelect={onHideSidebar}>Hide sidebar</ContextMenuItem> : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
