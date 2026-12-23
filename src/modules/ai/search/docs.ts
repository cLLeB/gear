// Documentation the user adds once by its address and then names with "@".
// Its pages are read from the site, kept on this computer, and searched there.

import { create } from "zustand";
import { proxyFetch } from "../lib/proxyFetch";
import { htmlToText } from "../tools/web";
import { chunk } from "./chunks";
import { type Passage, WordIndex } from "./rank";
import { stored } from "./vectors";

export interface DocSet {
  name: string;
  url: string;
  pages: number;
  at: number;
}
interface Page {
  url: string;
  title: string;
  text: string;
}

const KEY = "gear.ai.docs";
const MAX_PAGES = 200;
const AT_ONCE = 6;

function read(): DocSet[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((d) => typeof d?.name === "string" && typeof d.url === "string") : [];
  } catch {
    return [];
  }
}
export const useDocs = create<{ sets: DocSet[] }>(() => ({ sets: read() }));
function write(sets: DocSet[]): void {
  localStorage.setItem(KEY, JSON.stringify(sets));
  useDocs.setState({ sets });
}

/** The part of a site the documentation is taken to be: the folder of its first page. */
export function scopeOf(url: string): string {
  const u = new URL(url);
  const path = /\.[a-z]{2,5}$/i.test(u.pathname) || !u.pathname.endsWith("/") ? u.pathname.replace(/[^/]*$/, "") : u.pathname;
  // ".../docs" is a folder too, written without its slash.
  const own = !/\.[a-z]{2,5}$/i.test(u.pathname) && !u.pathname.endsWith("/") && path === "/" ? `${u.pathname}/` : path;
  return u.origin + own;
}

const NOT_PAGE = /\.(png|jpe?g|gif|svg|webp|ico|pdf|zip|gz|tar|css|js|mjs|json|xml|rss|woff2?|mp4|webm|exe|dmg|whl)$/i;

export function linksIn(html: string, base: string, scope: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    try {
      const u = new URL((m[1] ?? m[2]).replace(/&amp;/g, "&"), base);
      u.hash = "";
      u.search = "";
      if ((u.href.startsWith(scope) || `${u.href}/` === scope) && !NOT_PAGE.test(u.pathname)) out.add(u.href);
    } catch {
      /* not an address */
    }
  }
  return [...out];
}

/** Reads a site from its first page on, following links that stay in its folder. */
export async function crawl(start: string, onPage?: (n: number) => void, get: typeof fetch = proxyFetch, signal?: AbortSignal): Promise<Page[]> {
  const scope = scopeOf(start);
  const queue = [start];
  const seen = new Set([start.replace(/\/$/, "")]);
  const pages: Page[] = [];
  const texts = new Set<string>();
  let first: string | null = null;
  const one = async (url: string) => {
    try {
      const res = await get(url, { headers: { accept: "text/html,text/markdown,text/plain;q=0.9" }, signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const type = res.headers.get("content-type") ?? "";
      if (!/text|html|markdown/.test(type)) return;
      const body = await res.text();
      const html = /html/.test(type);
      const { title, text } = html ? htmlToText(body, url) : { title: url.split("/").pop() ?? url, text: body };
      // The same page under two addresses.
      if (text.trim().length > 80 && !texts.has(text)) {
        texts.add(text);
        pages.push({ url, title: title || url, text: text.slice(0, 200_000) });
        onPage?.(pages.length);
      }
      if (!html) return;
      for (const l of linksIn(body, url, scope)) {
        const k = l.replace(/\/$/, "");
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push(l);
      }
    } catch (e) {
      if (url === start) first = e instanceof Error ? e.message : String(e);
    }
  };
  while (queue.length && pages.length < MAX_PAGES && !signal?.aborted) await Promise.all(queue.splice(0, AT_ONCE).map(one));
  if (!pages.length) throw new Error(first ?? "There is no text on that page. It may only be drawn by a script.");
  return pages.slice(0, MAX_PAGES);
}

const indexes = new Map<string, WordIndex>();

export async function addDocs(name: string, url: string, onPage?: (n: number) => void, signal?: AbortSignal): Promise<DocSet> {
  const pages = await crawl(url, onPage, proxyFetch, signal);
  if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
  await stored("docs", "readwrite", (s) => s.put(pages, name));
  indexes.delete(name);
  const set: DocSet = { name, url, pages: pages.length, at: Date.now() };
  write([...useDocs.getState().sets.filter((d) => d.name !== name), set].sort((a, b) => a.name.localeCompare(b.name)));
  return set;
}

export async function removeDocs(name: string): Promise<void> {
  write(useDocs.getState().sets.filter((d) => d.name !== name));
  indexes.delete(name);
  await stored("docs", "readwrite", (s) => s.delete(name)).catch(() => {});
}

export function findDocs(name: string): DocSet | undefined {
  const n = name.trim().toLowerCase();
  const { sets } = useDocs.getState();
  return sets.find((d) => d.name.toLowerCase() === n) ?? sets.find((d) => d.name.toLowerCase().includes(n));
}

export async function searchDocs(set: DocSet, query: string, limit: number): Promise<Passage[]> {
  let index = indexes.get(set.name);
  if (!index) {
    index = new WordIndex();
    const pages = (await stored<Page[] | undefined>("docs", "readonly", (s) => s.get(set.name))) ?? [];
    if (!pages.length) throw new Error(`The saved pages of ${set.name} are gone. Add it again.`);
    for (const p of pages) index.put(p.url, chunk(p.url, p.text, p.title));
    indexes.set(set.name, index);
  }
  return index.search(query, limit);
}
