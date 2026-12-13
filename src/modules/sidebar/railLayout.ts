import type { SidebarViewId } from "./types";

/** A rail button with its gap (h-9 + gap-1). */
const SLOT = 40;
/** The rail's vertical padding plus the minimum spacer above the tools. */
const CHROME = 16 + 8;

/**
 * Which views fit in a rail of `height` px above `tools` fixed buttons; the
 * rest go behind a "More" button, which takes one slot itself. Before the rail
 * has been measured (height 0) everything shows.
 */
export function fitRailViews<T>(views: T[], height: number, tools: number): { visible: T[]; overflow: T[] } {
  if (height <= 0) return { visible: views, overflow: [] };
  const slots = Math.floor((height - CHROME) / SLOT) - tools;
  if (slots >= views.length) return { visible: views, overflow: [] };
  const fit = Math.max(1, slots - 1);
  return { visible: views.slice(0, fit), overflow: views.slice(fit) };
}

const KEY = "gear.rail.hiddenViews";

export function loadHiddenViews(): Set<SidebarViewId> {
  try {
    const raw = localStorage.getItem(KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? (list as SidebarViewId[]) : []);
  } catch {
    return new Set();
  }
}

export function saveHiddenViews(hidden: Set<SidebarViewId>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...hidden]));
  } catch {
    /* storage unavailable */
  }
}
