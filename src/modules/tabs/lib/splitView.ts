// Two tabs shown at once. The active tab stays the one everything else in the
// app acts on; a split only adds a second visible tab and says where both go.

import type { CSSProperties } from "react";
import { create } from "zustand";

export type SplitSide = "first" | "second";
export type SplitDirection = "row" | "col";

export interface SplitView {
  /** Tab on the left (or top). */
  first: number;
  /** Tab on the right (or bottom). */
  second: number;
  /** Side holding the active tab: the one the next opened file lands in. */
  focus: SplitSide;
  /** Share of the space the first side takes. */
  ratio: number;
  dir: SplitDirection;
}

const MIN_RATIO = 0.15;
export const SPLIT_GAP = 5;
export const SPLIT_HEADER = 26;

export const otherSide = (side: SplitSide): SplitSide => (side === "first" ? "second" : "first");
export const clampRatio = (r: number): number => (Number.isFinite(r) ? Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, r)) : 0.5);

// ── what is on screen ─────────────────────────────────────────────────────

export interface Resolved {
  /** What to remember for this space. */
  split: SplitView | null;
  /** What to draw now; null shows the active tab alone. */
  shown: SplitView | null;
  /** Tab that has to become active because the focused side closed. */
  activate: number | null;
}

const NONE: Resolved = { split: null, shown: null, activate: null };

/**
 * Fits the remembered split to the tabs as they are now: a tab opened from one
 * side replaces that side, and closing a side leaves the other alone.
 * `known` holds every tab id seen before this change.
 */
export function resolveSplit(prev: SplitView | null | undefined, activeId: number, spaceTabs: readonly { id: number }[], known: ReadonlySet<number>): Resolved {
  if (!prev || prev.first === prev.second) return NONE;
  const has = (id: number) => spaceTabs.some((t) => t.id === id);
  const missing = (["first", "second"] as const).filter((s) => !has(prev[s]));
  // Set just before the tab it names is rendered.
  if (missing.some((s) => !known.has(prev[s]))) return { split: prev, shown: null, activate: null };
  if (missing.length === 2) return NONE;
  // Another space's tab is active for a moment while spaces switch.
  if (!has(activeId)) return { split: prev, shown: null, activate: null };

  if (missing.length === 1) {
    const gone = missing[0];
    const left = prev[otherSide(gone)];
    if (gone !== prev.focus || activeId === left) return NONE;
    // A preview tab swapped for the next file keeps its side.
    if (!known.has(activeId)) {
      const split = { ...prev, [gone]: activeId };
      return { split, shown: split, activate: null };
    }
    return { ...NONE, activate: left };
  }

  const at: SplitSide | null = activeId === prev.first ? "first" : activeId === prev.second ? "second" : null;
  const split = at === null ? { ...prev, [prev.focus]: activeId } : at === prev.focus ? prev : { ...prev, focus: at };
  return { split, shown: split, activate: null };
}

/** Puts `id` on `side`, keeping whatever the other side shows. */
export function placeOn(prev: SplitView | null, id: number, side: SplitSide, counterpart: number, dir: SplitDirection): SplitView | null {
  if (id === counterpart) return null;
  const other = otherSide(side);
  return { ratio: prev?.ratio ?? 0.5, dir, focus: side, [side]: id, [other]: counterpart } as unknown as SplitView;
}

// ── where each tab goes ───────────────────────────────────────────────────

export interface Placement {
  visible: boolean;
  style?: CSSProperties;
}

export function placeTab(id: number, activeId: number, split: SplitView | null | undefined): Placement {
  if (!split) return { visible: id === activeId };
  const side: SplitSide | null = id === split.first ? "first" : id === split.second ? "second" : null;
  if (!side) return { visible: false };
  return { visible: true, style: { inset: insetOf(split, side, SPLIT_HEADER) } };
}

/** CSS `inset` of one side; `header` leaves room for its title bar. */
export function insetOf(split: Pick<SplitView, "ratio" | "dir">, side: SplitSide, header = 0): string {
  const pct = split.ratio * 100;
  const half = SPLIT_GAP / 2;
  const end = `calc(${100 - pct}% + ${half}px)`;
  const start = `calc(${pct}% + ${half}px)`;
  if (split.dir === "row") return side === "first" ? `${header}px ${end} 0px 0px` : `${header}px 0px 0px ${start}`;
  if (side === "first") return `${header}px 0px ${end} 0px`;
  return `calc(${pct}% + ${half + header}px) 0px 0px 0px`;
}

/** Side a tab dropped at this point takes; x and y run from 0 to 1. */
export function dropTarget(x: number, y: number): { side: SplitSide; dir: SplitDirection } {
  const dy = Math.min(y, 1 - y);
  if (dy < 0.25 && dy < Math.min(x, 1 - x)) return { side: y < 0.5 ? "first" : "second", dir: "col" };
  return { side: x < 0.5 ? "first" : "second", dir: "row" };
}

// ── keeping it with the space ─────────────────────────────────────────────

/** A split by tab position, since ids change on every start. */
export type SavedSplit = SplitView;

export function saveSplit(split: SplitView | null | undefined, savedIds: readonly number[]): SavedSplit | undefined {
  if (!split) return undefined;
  const first = savedIds.indexOf(split.first);
  const second = savedIds.indexOf(split.second);
  return first < 0 || second < 0 ? undefined : { ...split, first, second };
}

export function restoreSplit(saved: SavedSplit | undefined, ids: readonly number[]): SplitView | null {
  if (!saved || typeof saved !== "object") return null;
  const first = ids[saved.first];
  const second = ids[saved.second];
  if (first === undefined || second === undefined || first === second) return null;
  return {
    first,
    second,
    focus: saved.focus === "second" ? "second" : "first",
    ratio: clampRatio(saved.ratio),
    dir: saved.dir === "col" ? "col" : "row",
  };
}

interface SplitState {
  /** One split per space. */
  splits: Record<string, SplitView>;
  set: (spaceId: string, split: SplitView | null) => void;
}

export const useSplitStore = create<SplitState>((set) => ({
  splits: {},
  set: (spaceId, split) =>
    set((s) => {
      if ((s.splits[spaceId] ?? null) === split) return s;
      const { [spaceId]: _, ...rest } = s.splits;
      return { splits: split ? { ...rest, [spaceId]: split } : rest };
    }),
}));
