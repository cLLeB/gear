import { app } from "@/app/appBridge";
import { cn } from "@/lib/utils";
import { ArrowDataTransferHorizontalIcon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { clampRatio, dropTarget, insetOf, SPLIT_GAP, SPLIT_HEADER, type SplitDirection, type SplitSide, type SplitView, useSplitStore } from "./lib/splitView";
import { labelFor } from "./lib/tabLabel";
import type { Tab } from "./lib/useTabs";
import { closeSplit, putOnSide, swapSides } from "./splitActions";
import { TabIcon } from "./TabBar";
import { TAB_MIME } from "./tabDrag";

const BUTTON = "flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground";

/** Title bars and the divider of a split. */
export function SplitChrome({ tabs, activeId, split, spaceId }: { tabs: Tab[]; activeId: number; split: SplitView; spaceId: string }) {
  const root = useRef<HTMLDivElement>(null);
  const row = split.dir === "row";
  const setRatio = (ratio: number) => useSplitStore.getState().set(spaceId, { ...split, ratio: clampRatio(ratio) });

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = root.current?.getBoundingClientRect();
    if (r) setRatio(row ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height);
  };

  const at = `calc(${split.ratio * 100}% - ${SPLIT_GAP / 2}px)`;
  return (
    <div ref={root} className="pointer-events-none absolute inset-0 z-10" data-split={split.dir}>
      {(["first", "second"] as const).map((side) => {
        const tab = tabs.find((t) => t.id === split[side]);
        return tab ? <SideHeader key={side} tab={tab} side={side} split={split} active={tab.id === activeId} /> : null;
      })}
      <div
        role="separator"
        aria-orientation={row ? "vertical" : "horizontal"}
        aria-label="Resize the split"
        aria-valuenow={Math.round(split.ratio * 100)}
        aria-valuemin={15}
        aria-valuemax={85}
        tabIndex={0}
        title="Drag to resize, double-click for equal sides"
        className={cn(
          "pointer-events-auto absolute touch-none bg-border/60 outline-none transition-colors hover:bg-primary/50 focus-visible:bg-primary/60",
          row ? "inset-y-0 cursor-col-resize" : "inset-x-0 cursor-row-resize",
        )}
        style={row ? { left: at, width: SPLIT_GAP } : { top: at, height: SPLIT_GAP }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onDoubleClick={() => setRatio(0.5)}
        onKeyDown={(e) => {
          const step = e.key === (row ? "ArrowLeft" : "ArrowUp") ? -0.02 : e.key === (row ? "ArrowRight" : "ArrowDown") ? 0.02 : 0;
          if (!step) return;
          e.preventDefault();
          setRatio(split.ratio + step);
        }}
      />
    </div>
  );
}

function SideHeader({ tab, side, split, active }: { tab: Tab; side: SplitSide; split: SplitView; active: boolean }) {
  return (
    <div className="pointer-events-none absolute" style={{ inset: insetOf(split, side) }}>
      <div
        className={cn(
          "pointer-events-auto flex items-center gap-1.5 border-b border-border/60 bg-card px-2 text-[11.5px]",
          active ? "text-foreground shadow-[inset_0_1.5px_0_var(--primary)]" : "text-muted-foreground",
        )}
        style={{ height: SPLIT_HEADER }}
        data-split-header={side}
        onPointerDown={() => app().activateTab(tab.id)}
      >
        <TabIcon tab={tab} />
        <span className="min-w-0 truncate" title={"path" in tab ? tab.path : undefined}>
          {labelFor(tab)}
        </span>
        {tab.kind === "editor" && tab.dirty && <span aria-label="Unsaved changes" className="size-1.5 shrink-0 rounded-full bg-foreground/70" />}
        <span className="flex-1" />
        {/* Kept off the header's own press, which would first activate this side. */}
        <button type="button" className={BUTTON} title="Swap the two sides" aria-label="Swap the two sides" onPointerDown={(e) => e.stopPropagation()} onClick={swapSides}>
          <HugeiconsIcon icon={ArrowDataTransferHorizontalIcon} size={12} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className={BUTTON}
          title="Hide this side (the tab stays open)"
          aria-label="Hide this side"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            closeSplit();
            app().activateTab(side === "first" ? split.second : split.first);
          }}
        >
          <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}

/** Half of the workspace a dragged tab would take, shown while one is dragged. */
export function SplitDropZone({ split }: { split: SplitView | null }) {
  const [dragging, setDragging] = useState(false);
  const [target, setTarget] = useState<{ side: SplitSide; dir: SplitDirection } | null>(null);
  const splitRef = useRef(split);
  splitRef.current = split;

  useEffect(() => {
    let timer = 0;
    const start = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes(TAB_MIME)) return;
      // A native drag ends at once when the page changes under it on dragstart.
      timer = window.setTimeout(() => setDragging(true), 0);
    };
    const end = () => {
      window.clearTimeout(timer);
      setDragging(false);
      setTarget(null);
    };
    window.addEventListener("dragstart", start);
    window.addEventListener("dragend", end);
    window.addEventListener("drop", end);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("dragstart", start);
      window.removeEventListener("dragend", end);
      window.removeEventListener("drop", end);
    };
  }, []);

  if (!dragging) return null;
  const locate = (e: React.DragEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const s = splitRef.current;
    // With a split open a drop replaces the side under the pointer.
    if (s) return { side: ((s.dir === "row" ? x : y) < s.ratio ? "first" : "second") as SplitSide, dir: s.dir };
    return dropTarget(x, y);
  };
  return (
    <div
      className="absolute inset-0 z-20"
      data-split-drop
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(TAB_MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const next = locate(e);
        setTarget((t) => (t?.side === next.side && t.dir === next.dir ? t : next));
      }}
      onDragLeave={() => setTarget(null)}
      onDrop={(e) => {
        const id = Number(e.dataTransfer.getData(TAB_MIME));
        if (!id) return;
        e.preventDefault();
        const { side, dir } = locate(e);
        putOnSide(id, side, dir);
      }}
    >
      {target && (
        <div
          className="pointer-events-none absolute rounded-md border-2 border-primary/60 bg-primary/15"
          style={{ inset: insetOf({ ratio: split?.ratio ?? 0.5, dir: target.dir }, target.side) }}
        />
      )}
    </div>
  );
}
