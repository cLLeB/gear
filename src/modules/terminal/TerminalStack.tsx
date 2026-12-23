import type { Tab } from "@/modules/tabs";
import { placeTab, type SplitView } from "@/modules/tabs/lib/splitView";
import { TabSlot } from "@/modules/tabs/TabSlot";
import type { SearchAddon } from "@xterm/addon-search";
import { useEffect, useMemo, useRef } from "react";
import { selectLiveTerminals } from "./lib/liveTerminals";
import { leafIds } from "./lib/panes";
import { findLeafNode, usePaneLayoutStore } from "./lib/paneLayout";
import { usePaneStatusStore } from "./features/paneStatus";
import { PaneTreeView } from "./PaneTreeView";
import type { TerminalPaneHandle } from "./TerminalPane";

type Props = {
  tabs: Tab[];
  activeId: number;
  split?: SplitView | null;
  /** Classes for each tab's own area, such as its padding. */
  slotClassName?: string;
  /** Register/unregister handle by leaf id (not tab id). */
  registerHandle: (leafId: number, handle: TerminalPaneHandle | null) => void;
  onSearchReady: (leafId: number, addon: SearchAddon) => void;
  onCwd: (leafId: number, cwd: string) => void;
  onExit: (leafId: number, code: number) => void;
  onFocusLeaf: (tabId: number, leafId: number) => void;
  onRenameLeaf?: (tabId: number, leafId: number, name: string) => void;
  onCloseLeaf?: (tabId: number, leafId: number) => void;
};

type Bundle = {
  setRef: (h: TerminalPaneHandle | null) => void;
  onSearchReady: (leafId: number, addon: SearchAddon) => void;
  onCwd: (leafId: number, cwd: string) => void;
  onExit: (leafId: number, code: number) => void;
};

export function TerminalStack({
  tabs,
  activeId,
  split,
  slotClassName,
  registerHandle,
  onSearchReady,
  onCwd,
  onExit,
  onFocusLeaf,
  onRenameLeaf,
  onCloseLeaf,
}: Props) {
  const terminals = useMemo(() => selectLiveTerminals(tabs), [tabs]);
  const zoomed = usePaneLayoutStore((s) => s.zoomed);
  const equalizeEpoch = usePaneLayoutStore((s) => s.equalizeEpoch);

  // Visiting a tab acknowledges any bell rung in its panes.
  useEffect(() => {
    const tab = terminals.find((t) => t.id === activeId);
    if (!tab) return;
    const store = usePaneStatusStore.getState();
    for (const id of leafIds(tab.paneTree)) if (store.attention[id]) store.setAttention(id, false);
  }, [terminals, activeId]);

  // Focus moving to another pane (keyboard, click on a label, AI) ends zoom.
  useEffect(() => {
    for (const t of terminals) {
      const z = zoomed[t.id];
      if (z !== undefined && (z !== t.activeLeafId || leafIds(t.paneTree).length < 2)) {
        usePaneLayoutStore.getState().unzoom(t.id);
      }
    }
  }, [terminals, zoomed]);

  const registerRef = useRef(registerHandle);
  const searchReadyRef = useRef(onSearchReady);
  const cwdRef = useRef(onCwd);
  const exitRef = useRef(onExit);
  useEffect(() => {
    registerRef.current = registerHandle;
  }, [registerHandle]);
  useEffect(() => {
    searchReadyRef.current = onSearchReady;
  }, [onSearchReady]);
  useEffect(() => {
    cwdRef.current = onCwd;
  }, [onCwd]);
  useEffect(() => {
    exitRef.current = onExit;
  }, [onExit]);

  const bundles = useRef(new Map<number, Bundle>());
  const getBundle = (leafId: number): Bundle => {
    let b = bundles.current.get(leafId);
    if (!b) {
      b = {
        setRef: (h) => registerRef.current(leafId, h),
        onSearchReady: (id, addon) => searchReadyRef.current(id, addon),
        onCwd: (id, cwd) => cwdRef.current(id, cwd),
        onExit: (id, code) => exitRef.current(id, code),
      };
      bundles.current.set(leafId, b);
    }
    return b;
  };

  useEffect(() => {
    const live = new Set<number>();
    for (const t of terminals)
      for (const id of leafIds(t.paneTree)) live.add(id);
    for (const id of bundles.current.keys()) {
      if (!live.has(id)) bundles.current.delete(id);
    }
  }, [terminals]);

  return (
    <div className="relative h-full w-full">
      {terminals.map((t) => {
        const tabVisible = placeTab(t.id, activeId, split).visible;
        const zoomLeaf =
          zoomed[t.id] === t.activeLeafId && leafIds(t.paneTree).length > 1
            ? findLeafNode(t.paneTree, t.activeLeafId)
            : null;
        return (
          <TabSlot
            key={t.id}
            id={t.id}
            activeId={activeId}
            split={split}
            // Scopes pane-bounds measurement to this tab (see livePaneBounds).
            data-terminal-tab={t.id}
            className={slotClassName}
          >
            <PaneTreeView
              node={zoomLeaf ?? t.paneTree}
              showLabel={zoomLeaf !== null}
              zoomed={zoomLeaf !== null}
              equalizeEpoch={equalizeEpoch[t.id] ?? 0}
              tabVisible={tabVisible}
              tabFocused={t.id === activeId}
              activeLeafId={t.activeLeafId}
              blocks={t.blocks ?? false}
              isPrivate={t.private === true}
              shellPath={t.shellPath}
              onFocusLeaf={(leafId) => onFocusLeaf(t.id, leafId)}
              onRenameLeaf={
                onRenameLeaf
                  ? (leafId, name) => onRenameLeaf(t.id, leafId, name)
                  : undefined
              }
              onCloseLeaf={
                onCloseLeaf ? (leafId) => onCloseLeaf(t.id, leafId) : undefined
              }
              getBundle={getBundle}
            />
          </TabSlot>
        );
      })}
    </div>
  );
}
