/**
 * Live reload for pages served by Run (the "Live Server" workflow): a save
 * under the served folder reloads the browser-pane tabs showing that server,
 * for as long as the run serving it is going.
 */

import { listen } from "@tauri-apps/api/event";
import { app } from "@/app/appBridge";
import { useRunDock } from "./runDock";

type Served = { prefix: string; root: string; leafId: number };

const served = new Map<number, Served>();
let unlisten: Promise<() => void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const pending = new Set<string>();

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** Saves that should reload a page: anything but dependency/VCS folders and logs. */
export function reloadsFor(path: string, roots: { prefix: string; root: string }[]): string[] {
  const p = norm(path);
  if (/\/(node_modules|\.git|__pycache__)\//.test(p) || p.endsWith(".log")) return [];
  return roots.filter((r) => p.startsWith(`${norm(r.root)}/`)).map((r) => r.prefix);
}

function running(leafId: number): boolean {
  return Object.values(useRunDock.getState().runs).some((r) => r.leafId === leafId && r.status === "running");
}

/** Start reloading `prefix` pages on saves under `root` while the run in `leafId` lasts. */
export function watchServedPage(prefix: string, root: string, leafId: number): void {
  served.set(leafId, { prefix, root, leafId });
  unlisten ??= listen<{ path: string }>("fs:file-written", (e) => {
    for (const [leaf] of served) if (!running(leaf)) served.delete(leaf);
    for (const prefix of reloadsFor(e.payload.path, [...served.values()])) pending.add(prefix);
    if (!pending.size) return;
    if (timer) clearTimeout(timer);
    // One reload for a burst of saves (save-all, formatters).
    timer = setTimeout(() => {
      for (const prefix of pending) app().reloadPreviews(prefix);
      pending.clear();
    }, 150);
  });
}
