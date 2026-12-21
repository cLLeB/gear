// Web access for the agent: read a page (web_fetch) and search (web_search).
// Claude and OpenAI models search with their provider's own server-side tool;
// other models get a keyless search backed by DuckDuckGo's HTML results.

import { tool, type Tool } from "ai";
import { z } from "zod";
import type { ProviderId } from "../config";
import { proxyFetch } from "../lib/proxyFetch";

const PAGE_CAP = 60_000;
const UA = "Mozilla/5.0 (compatible; GearAgent/1.0; +https://github.com/cLLeB/Gear)";

const decodeEntities = (s: string) =>
  s
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");

/** Readable text from HTML: drops scripts/styles/nav chrome, keeps headings, lists, links and code. */
export function htmlToText(html: string, base?: string): { title: string; text: string } {
  const title = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? "");
  let body = /<main[\s\S]*?<\/main>/i.exec(html)?.[0] ?? /<article[\s\S]*?<\/article>/i.exec(html)?.[0] ?? /<body[\s\S]*<\/body>/i.exec(html)?.[0] ?? html;
  body = body
    .replace(/<(script|style|noscript|svg|template|iframe|head|title)[\s\S]*?<\/\1>/gi, "")
    .replace(/<(nav|footer|aside|form)[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const abs = (href: string) => {
    try {
      return base ? new URL(href, base).toString() : href;
    } catch {
      return href;
    }
  };
  let text = body
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, c: string) => `\n\`\`\`\n${c.replace(/<[^>]+>/g, "")}\n\`\`\`\n`)
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_m, c: string) => `\`${c.replace(/<[^>]+>/g, "")}\``)
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, n: string, c: string) => `\n\n${"#".repeat(Number(n))} ${c.replace(/<[^>]+>/g, "").trim()}\n\n`)
    .replace(/<a\s[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, c: string) => {
      const label = c.replace(/<[^>]+>/g, "").trim();
      return label ? `[${label}](${abs(decodeEntities(href))})` : "";
    })
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<(br|hr)\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|tr|table|ul|ol|blockquote|li)>/gi, "\n")
    .replace(/<t[dh][^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, "");
  text = decodeEntities(text)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\u200b/g, "")
    .trim();
  return { title, text };
}

/** DuckDuckGo's HTML results page → [{ title, url, snippet }]. */
export function parseDuckDuckGo(html: string): { title: string; url: string; snippet: string }[] {
  const out: { title: string; url: string; snippet: string }[] = [];
  const strip = (s?: string) => decodeEntities((s ?? "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
  // One chunk per result, so a missing snippet can't shift the others.
  for (const chunk of html.split(/(?=<a[^>]+class="result__a")/).slice(1)) {
    const a = /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(chunk);
    if (!a) continue;
    let url = decodeEntities(a[1]);
    const redirect = /[?&]uddg=([^&]+)/.exec(url);
    if (redirect) url = decodeURIComponent(redirect[1]);
    if (url.startsWith("//")) url = `https:${url}`;
    if (!/^https?:/.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    const snippet = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(chunk)?.[1];
    out.push({ title: strip(a[2]), url, snippet: strip(snippet) });
    if (out.length >= 10) break;
  }
  return out;
}

/** Hosts the user already let the agent read this session (keyed by chat session). */
const approvedHosts = new Map<string, Set<string>>();

function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.host.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function buildWebFetchTool(getSessionId: () => string | null) {
  const hosts = () => {
    const id = getSessionId() ?? "-";
    let set = approvedHosts.get(id);
    if (!set) approvedHosts.set(id, (set = new Set()));
    return set;
  };
  return {
    web_fetch: tool({
      description:
        "Fetch a web page or text file over HTTP(S) and return it as readable text (Markdown-ish, links kept). Use for documentation, changelogs, API references, GitHub files and issues. The first fetch from each site asks the user. Output is capped at 60KB; pass `offset` to read further.",
      inputSchema: z.object({
        url: z.string().describe("Absolute http(s) URL."),
        offset: z.number().int().min(0).optional().describe("Character offset to start from, for long pages."),
      }),
      // Reading a site the user already allowed this session needs no new approval.
      needsApproval: async ({ url }) => {
        const host = hostOf(url);
        return !host || !hosts().has(host);
      },
      execute: async ({ url, offset = 0 }) => {
        const host = hostOf(url);
        if (!host) return { error: "only http(s) URLs can be fetched", url };
        hosts().add(host);
        try {
          const res = await proxyFetch(url, { headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5" } });
          const type = res.headers.get("content-type") ?? "";
          if (!res.ok) return { error: `HTTP ${res.status}`, url };
          if (/^(image|audio|video)\/|application\/(pdf|zip|octet-stream)/.test(type)) return { error: `not a text page (${type})`, url };
          const raw = await res.text();
          const { title, text } = /html/.test(type) || /^\s*<(!doctype|html)/i.test(raw) ? htmlToText(raw, url) : { title: "", text: raw };
          const slice = text.slice(offset, offset + PAGE_CAP);
          return {
            url,
            title,
            content: slice,
            ...(offset + PAGE_CAP < text.length ? { truncated: true, nextOffset: offset + PAGE_CAP, totalChars: text.length } : {}),
          };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e), url };
        }
      },
    }),
  };
}

const keylessSearch = () =>
  tool({
    description: "Search the web. Returns up to 10 results (title, url, snippet); read the promising ones with web_fetch.",
    inputSchema: z.object({ query: z.string().min(1) }),
    execute: async ({ query }) => {
      try {
        const res = await proxyFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { headers: { "user-agent": UA } });
        if (!res.ok) return { error: `search failed: HTTP ${res.status}` };
        const results = parseDuckDuckGo(await res.text());
        return results.length ? { query, results } : { query, results, note: "no results; try different words" };
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
    },
  });

/** `web_search`: the provider's own search tool where there is one, else the keyless one. */
export async function buildWebSearchTool(provider: ProviderId): Promise<Record<string, Tool>> {
  try {
    if (provider === "anthropic") {
      const { anthropic } = await import("@ai-sdk/anthropic");
      return { web_search: anthropic.tools.webSearch_20250305({ maxUses: 5 }) as Tool };
    }
    if (provider === "openai") {
      const { openai } = await import("@ai-sdk/openai");
      return { web_search: openai.tools.webSearch({}) as Tool };
    }
  } catch {
    /* fall through to the keyless search */
  }
  return { web_search: keylessSearch() };
}
