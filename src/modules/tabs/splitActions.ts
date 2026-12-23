// Opening, moving and closing the split: shared by the tab menu, the explorer,
// quick open, the palette and the shortcuts.

import { app } from "@/app/appBridge";
import { quickPick } from "@/modules/quick-pick";
import { useSpaces } from "@/modules/spaces/lib/useSpaces";
import { toast } from "sonner";
import { otherSide, placeOn, type SplitDirection, type SplitSide, type SplitView, useSplitStore } from "./lib/splitView";
import { labelFor } from "./lib/tabLabel";
import { DEFAULT_SPACE_ID, type Tab } from "./lib/useTabs";
import { tabsByRecency } from "./tabActions";

const spaceId = () => useSpaces.getState().activeId ?? DEFAULT_SPACE_ID;

export const currentSplit = (): SplitView | null => useSplitStore.getState().splits[spaceId()] ?? null;

/** Tabs of this space that can share the screen, most recently used first. */
function candidates(except: number): Tab[] {
  const space = spaceId();
  return tabsByRecency(app().tabs()).filter((t) => t.id !== except && (t.spaceId ?? DEFAULT_SPACE_ID) === space && !(t.kind === "terminal" && t.run));
}

function apply(split: SplitView | null, activate: number): boolean {
  if (!split) return false;
  useSplitStore.getState().set(spaceId(), split);
  app().activateTab(activate);
  return true;
}

/** Shows `id` on `side`; the other side keeps its tab, or gets the last used one. */
export function putOnSide(id: number, side: SplitSide, dir: SplitDirection): boolean {
  const prev = currentSplit();
  const kept = prev?.[otherSide(side)];
  const active = app().activeTabId();
  const counterpart = kept !== undefined && kept !== id ? kept : active !== id ? active : candidates(id)[0]?.id;
  if (counterpart === undefined) {
    toast.info("Open another tab to show two side by side");
    return false;
  }
  return apply(placeOn(prev, id, side, counterpart, dir), id);
}

/** Shows `id` beside the active tab. */
export function openToSide(id: number, dir?: SplitDirection): boolean {
  const prev = currentSplit();
  if (prev && (prev.first === id || prev.second === id)) {
    if (dir && dir !== prev.dir) useSplitStore.getState().set(spaceId(), { ...prev, dir });
    app().activateTab(id);
    return true;
  }
  return putOnSide(id, prev ? otherSide(prev.focus) : "second", dir ?? prev?.dir ?? "row");
}

export interface ToSide {
  /** Opens Markdown as text rather than as a page. */
  raw?: boolean;
  /** Side for the file when nothing is split yet; the right one by default. */
  side?: SplitSide;
  /** Leaves the keyboard where it is. */
  stay?: boolean;
}

/** Opens a file beside whatever is active now. */
export function openFileToSide(path: string, { raw, side: first = "second", stay }: ToSide = {}): void {
  const before = app().activeTabId();
  const prev = currentSplit();
  const id = app().openTab(path, raw);
  if (id === null || id === before) return;
  const side = prev ? otherSide(prev.focus) : first;
  if (prev?.[otherSide(side)] === id) return;
  apply(placeOn(prev, id, side, before, prev?.dir ?? "row"), stay ? before : id);
}

export function closeSplit(): void {
  useSplitStore.getState().set(spaceId(), null);
}

/** Shows the last used tab beside (or below) this one; turns an open split that way. */
export function splitWithRecent(dir: SplitDirection): void {
  const split = currentSplit();
  if (split) return useSplitStore.getState().set(spaceId(), { ...split, dir });
  const next = candidates(app().activeTabId())[0];
  if (next) openToSide(next.id, dir);
  else toast.info("Open another tab to show two side by side");
}

/** Splits with the last used tab, or goes back to one. */
export function toggleSplit(): void {
  if (currentSplit()) closeSplit();
  else splitWithRecent("row");
}

/** Moves to the other side; false when nothing is split. */
export function focusOtherSide(): boolean {
  const split = currentSplit();
  if (!split) return false;
  app().activateTab(split[otherSide(split.focus)]);
  app().focusActiveTab();
  return true;
}

async function pickToSide(dir: SplitDirection): Promise<void> {
  const list = candidates(app().activeTabId());
  const id = await quickPick(
    list.map((t) => ({ label: labelFor(t), description: t.kind, value: t.id })),
    { title: dir === "row" ? "Show beside this tab" : "Show below this tab", placeholder: "Most recently used first", emptyText: "No other tabs" },
  );
  if (id !== undefined) openToSide(id, dir);
}

function withSplit(change: (s: SplitView) => SplitView): void {
  const split = currentSplit();
  if (split) useSplitStore.getState().set(spaceId(), change(split));
  else toast.info("No split is open");
}

export const swapSides = () => withSplit((s) => ({ ...s, first: s.second, second: s.first, focus: otherSide(s.focus), ratio: 1 - s.ratio }));

export const SPLIT_ACTIONS = [
  { id: "split.toggle", label: "Split: Two tabs side by side (on / off)", keywords: ["editor", "side by side", "compare", "two files", "group", "columns"], run: toggleSplit },
  { id: "split.right", label: "Split: Show a tab to the right…", keywords: ["editor group", "open to the side", "beside"], run: () => pickToSide("row") },
  { id: "split.down", label: "Split: Show a tab below…", keywords: ["editor group", "stacked", "under"], run: () => pickToSide("col") },
  { id: "split.focusOther", label: "Split: Go to the other side", keywords: ["focus", "next group", "switch side"], run: () => void (focusOtherSide() || toast.info("No split is open")) },
  { id: "split.swap", label: "Split: Swap the two sides", keywords: ["move", "exchange", "flip"], run: swapSides },
  { id: "split.direction", label: "Split: Side by side or stacked", keywords: ["rotate", "layout", "horizontal", "vertical"], run: () => withSplit((s) => ({ ...s, dir: s.dir === "row" ? "col" : "row" })) },
  { id: "split.close", label: "Split: Back to one tab", keywords: ["unsplit", "single", "join groups"], run: closeSplit },
];
