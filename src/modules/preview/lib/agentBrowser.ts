// The browser pane as the agent sees it: which page is in front, whether it
// has finished loading, and a way to run Gear's page script in it.

import { invoke } from "@tauri-apps/api/core";
import type { BrowserEvent } from "./nativeBrowser";
import page from "./agentPage.js?raw";

interface View {
  tabId: number;
  key: string;
  url: string;
  loading: boolean;
}

/** Open pages, the one last looked at at the end. */
let views: View[] = [];
/** When the agent last used a page, so a background tab it works in stays open. */
const used = new Map<string, number>();
/** Addresses the agent is about to open: their tabs record the console from the start. */
const expected = new Set<string>();

export const KEEP_MS = 10 * 60_000;

export function viewOpened(v: { tabId: number; key: string; url: string }): void {
  views = [...views.filter((x) => x.key !== v.key), { ...v, loading: true }];
}
export function viewClosed(key: string): void {
  views = views.filter((v) => v.key !== key);
  used.delete(key);
}
export function viewShown(key: string): void {
  const v = views.find((x) => x.key === key);
  if (v) views = [...views.filter((x) => x !== v), v];
}
export function viewEvent(e: BrowserEvent): void {
  const v = views.find((x) => x.key === e.key);
  if (!v) return;
  if (e.kind === "navigated" || e.kind === "loading") v.loading = true;
  if (e.kind === "loaded") v.loading = false;
  if (e.kind === "navigated" || e.kind === "loaded") v.url = e.url;
}
export const keepsOpen = (key: string, now = Date.now()): boolean => now - (used.get(key) ?? 0) < KEEP_MS;

export const currentView = (): View | null => views[views.length - 1] ?? null;

const same = (a: string, b: string) => a.replace(/\/$/, "") === b.replace(/\/$/, "");

export function expectAgentPage(url: string): void {
  expected.add(url.replace(/\/$/, ""));
}
/** Whether this address was opened by the agent; answers yes once. */
export const takeAgentPage = (url: string): boolean => expected.delete(url.replace(/\/$/, ""));

export function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.host : null;
  } catch {
    return null;
  }
}

/** This computer: the user's own dev servers. */
export function isLocalHost(host: string): boolean {
  const name = host.replace(/:\d+$/, "").toLowerCase();
  return name === "localhost" || name === "[::1]" || name === "0.0.0.0" || /^127(\.\d+){3}$/.test(name) || name.endsWith(".localhost");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type PageAnswer = { url: string; host: string; title: string; error?: string; moved?: boolean } & Record<string, unknown>;

/** Runs one command of the page script in a view. */
export async function inPage(key: string, cmd: Record<string, unknown>): Promise<PageAnswer> {
  used.set(key, Date.now());
  const json = await invoke<string>("browser_eval", { key, script: `${page.trim().replace(/;$/, "")}(${JSON.stringify(cmd)})` });
  const v = JSON.parse(json || "null") as PageAnswer | null;
  if (!v || typeof v !== "object") throw new Error("the page gave no answer");
  return v;
}

/** Waits until the page has loaded and, when given, shows `text`. False when it took too long. */
export async function settled(key: string, opts: { text?: string; host?: string; ms?: number } = {}): Promise<boolean> {
  const until = Date.now() + (opts.ms ?? 10_000);
  // A click's navigation starts a moment later.
  await sleep(150);
  for (;;) {
    const v = views.find((x) => x.key === key);
    if (!v) return false;
    if (!v.loading) {
      const s = await inPage(key, { do: "state", text: opts.text, host: opts.host }).catch(() => null);
      if (s?.moved) return false;
      if (s && s.ready !== "loading" && (!opts.text || s.found)) return true;
    }
    if (Date.now() > until) return false;
    await sleep(200);
  }
}

/** Waits for a tab the agent opened to have its page. */
export async function opened(url: string, ms = 10_000): Promise<View | null> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = currentView();
    if (v && (same(v.url, url) || hostOf(v.url) === hostOf(url))) return v;
    await sleep(100);
  }
  return null;
}

export interface Shot {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

/** A picture's size, small enough for a model: at most 1280 pixels wide and 2400 high. */
export function shotOf(p: { x: number; y: number; width: number; height: number; dpr: number }): Shot {
  const dpr = p.dpr > 0 ? p.dpr : 1;
  const scale = Math.min(1, 1280 / (p.width * dpr), 2400 / (p.height * dpr));
  return { x: p.x, y: p.y, width: p.width, height: p.height, scale: Math.round(scale * 1000) / 1000 };
}

export const screenshot = (key: string, shot: Shot) => {
  used.set(key, Date.now());
  return invoke<string>("browser_screenshot", { key, shot });
};

/** For tests. */
export function resetViews(): void {
  views = [];
  used.clear();
  expected.clear();
}
