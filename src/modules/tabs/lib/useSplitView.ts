import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { resolveSplit, useSplitStore, type SplitView } from "./splitView";
import { DEFAULT_SPACE_ID, type Tab } from "./useTabs";

interface Options {
  tabs: Tab[];
  activeId: number;
  spaceId: string;
  setActiveId: (id: number) => void;
  /** Starts a restored tab. */
  wakeTab: (id: number) => void;
}

/** The split to draw for the current space, kept in step with its tabs. */
export function useSplitView({ tabs, activeId, spaceId, setActiveId, wakeTab }: Options): SplitView | null {
  const stored = useSplitStore((s) => s.splits[spaceId] ?? null);
  const known = useRef(new Set<number>());
  const spaceTabs = useMemo(() => tabs.filter((t) => (t.spaceId ?? DEFAULT_SPACE_ID) === spaceId && !(t.kind === "terminal" && t.run)), [tabs, spaceId]);
  const { split, shown, activate } = resolveSplit(stored, activeId, spaceTabs, known.current);

  // Before paint, so a closed side never flashes the tab next to it.
  useLayoutEffect(() => {
    for (const t of tabs) known.current.add(t.id);
    useSplitStore.getState().set(spaceId, split);
    if (activate !== null) setActiveId(activate);
  });

  // A restored tab starts when it is first seen; the second side counts too.
  const beside = shown ? shown[shown.focus === "first" ? "second" : "first"] : null;
  useEffect(() => {
    if (beside !== null) wakeTab(beside);
  }, [beside, tabs, wakeTab]);

  // A click in a web page never reaches this document: the page takes the
  // keyboard while the window itself stays focused.
  const webBeside = beside !== null && tabs.some((t) => t.id === beside && t.kind === "preview" && t.url);
  useEffect(() => {
    if (!webBeside || beside === null) return;
    const onBlur = () => {
      setTimeout(() => {
        if (document.hasFocus()) return;
        void getCurrentWindow()
          .isFocused()
          .then((focused) => focused && setActiveId(beside))
          .catch(() => {});
      }, 50);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [webBeside, beside, setActiveId]);

  return shown;
}
