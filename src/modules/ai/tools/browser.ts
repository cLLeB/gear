// The browser pane for the agent: open a page, read it, act on it, look at it
// and see its errors - so it can check its own work in a running app. Pages on
// this computer are free to use; any other site asks first, since the user may
// be signed in there.

import { tool } from "ai";
import { z } from "zod";
import type { ProviderId } from "../config";
import { currentView, expectAgentPage, hostOf, inPage, isLocalHost, opened, screenshot, settled, shotOf } from "@/modules/preview/lib/agentBrowser";
import { browser } from "@/modules/preview/lib/nativeBrowser";
import { asksFirst, type ToolContext } from "./context";

/** Pictures of this run, by id: the chat keeps the id, not the picture. */
const shots = new Map<string, string>();
const KEEP_SHOTS = 4;
let shotSeq = 0;

export const shotUrl = (id: string): string | null => (shots.has(id) ? `data:image/jpeg;base64,${shots.get(id)}` : null);

export function keepShot(data: string): string {
  const id = `shot-${Date.now().toString(36)}-${++shotSeq}`;
  shots.set(id, data);
  // Map keeps insertion order: drop the oldest.
  for (const old of shots.keys()) {
    if (shots.size <= KEEP_SHOTS) break;
    shots.delete(old);
  }
  return id;
}

/** Providers whose API takes pictures in a tool's answer. */
const SEES_TOOL_IMAGES = new Set<ProviderId>(["anthropic", "openai", "google"]);

const NO_PAGE = { error: "no page is open; use browser_open first" };

/** After acting: wait for what follows, then say what the page looks like now. */
async function after(key: string, host: string, waitFor?: string) {
  const ok = await settled(key, { text: waitFor, ms: waitFor ? 15_000 : 8_000, host });
  const now = await inPage(key, { do: "read", interactive: false, maxChars: 6_000, host }).catch((e) => ({ error: String(e) }));
  return { ...(waitFor && !ok ? { wait: `"${waitFor}" did not appear` } : {}), page: now };
}

export function buildBrowserTools(ctx: ToolContext, provider: ProviderId) {
  const target = () => {
    const v = currentView();
    return v ? { key: v.key, host: hostOf(v.url) ?? "" } : null;
  };
  return {
    browser_open: tool({
      description:
        "Open a page in Gear's browser pane, or go back, forward or reload. Use it for the project's dev server (e.g. http://localhost:5173) and to check your work in the running app. Sites other than this computer ask the user first. Returns the page as text with numbered elements for browser_act.",
      inputSchema: z.object({
        url: z.string().optional().describe("Absolute http(s) address. Leave out with `go`."),
        go: z.enum(["back", "forward", "reload"]).optional(),
        wait_for: z.string().optional().describe("Text to wait for before reading."),
      }),
      needsApproval: asksFirst("browser_open", ctx),
      execute: async ({ url, go, wait_for }) => {
        try {
          if (!url) {
            const t = target();
            if (!t || !go) return t ? { error: "give a url, or go: back, forward or reload" } : NO_PAGE;
            await browser.command(t.key, go);
            await settled(t.key, { text: wait_for });
            const now = target();
            // Going back can lead to another site.
            if (now && now.host !== t.host) return { note: `the page is now on ${now.host}; read it with browser_read` };
            return await after(t.key, t.host, wait_for);
          }
          const host = hostOf(url);
          if (!host) return { error: "only http and https pages can be opened", url };
          const now = currentView();
          if (now && hostOf(now.url) === host) await browser.navigate(now.key, url);
          else {
            expectAgentPage(url);
            if (!ctx.openPreview(url)) return { error: "the browser pane isn't available", url };
          }
          const v = await opened(url);
          if (!v) return { error: "the page didn't open; Gear's window may be hidden", url };
          return await after(v.key, host, wait_for);
        } catch (e) {
          return { error: String(e), url };
        }
      },
    }),

    browser_read: tool({
      description:
        "Read the page open in Gear's browser pane as text: headings, text, and every control with its number and state. Read again after the page changes; numbers of elements that stay remain the same.",
      inputSchema: z.object({
        interactive: z.boolean().optional().describe("Only links, buttons and fields."),
        ref: z.number().int().optional().describe("Only this element's part of the page."),
        wait_for: z.string().optional().describe("Text to wait for first (up to 15 seconds)."),
      }),
      needsApproval: asksFirst("browser_read", ctx),
      execute: async ({ interactive, ref, wait_for }) => {
        const t = target();
        if (!t) return NO_PAGE;
        try {
          const ok = await settled(t.key, { text: wait_for, ms: wait_for ? 15_000 : 5_000, host: t.host });
          return { ...(await inPage(t.key, { do: "read", interactive, ref, host: t.host })), ...(wait_for && !ok ? { wait: `"${wait_for}" did not appear` } : {}) };
        } catch (e) {
          return { error: String(e) };
        }
      },
    }),

    browser_act: tool({
      description:
        "Do something on the page open in Gear's browser pane: click, type, select an option, press a key, hover or scroll. Name the element by its number from browser_read (`ref`) or its visible label (`text`). Returns the page afterwards. Never fills in passwords or payment details.",
      inputSchema: z.object({
        action: z.enum(["click", "type", "select", "press", "hover", "scroll"]),
        ref: z.number().int().optional(),
        text: z.string().optional().describe("The element's label, when you have no number."),
        value: z.string().optional().describe("Text to type (replaces what is there), option to select, key to press (Enter, Escape, ctrl+a), or up/down/top/bottom to scroll."),
        submit: z.boolean().optional().describe("Press Enter after typing."),
        wait_for: z.string().optional().describe("Text that shows it worked; waits up to 15 seconds for it."),
      }),
      needsApproval: asksFirst("browser_act", ctx),
      execute: async ({ action, ref, text, value, submit, wait_for }) => {
        const t = target();
        if (!t) return NO_PAGE;
        try {
          const r = await inPage(t.key, { do: "act", action, ref, text, value, submit, host: t.host });
          if (r.error) return { error: r.error, url: r.url };
          const now = target();
          return { did: r.did ?? action, ...(r.note ? { note: r.note } : {}), ...(await after(now?.key ?? t.key, t.host, wait_for)) };
        } catch (e) {
          return { error: String(e) };
        }
      },
    }),

    browser_screenshot: tool({
      description:
        "Take a picture of the page open in Gear's browser pane, to check layout and appearance. For text and controls use browser_read, which is cheaper and gives element numbers.",
      inputSchema: z.object({
        ref: z.number().int().optional().describe("Only this element."),
        full_page: z.boolean().optional().describe("The whole page instead of the visible part."),
      }),
      needsApproval: asksFirst("browser_screenshot", ctx),
      execute: async ({ ref, full_page }) => {
        const t = target();
        if (!t) return NO_PAGE;
        try {
          await settled(t.key, { ms: 5_000, host: t.host });
          const p = await inPage(t.key, { do: "shot", ref, full: full_page, host: t.host });
          if (p.error) return { error: p.error };
          const data = await screenshot(t.key, shotOf(p as unknown as Parameters<typeof shotOf>[0]));
          return { shot: keepShot(data), url: p.url, title: p.title };
        } catch (e) {
          return { error: String(e) };
        }
      },
      toModelOutput: ({ output }) => {
        const o = output as { shot?: string; url?: string; error?: string };
        const data = o.shot ? shots.get(o.shot) : undefined;
        if (!o.shot) return { type: "json", value: { error: o.error ?? "no picture" } };
        if (!SEES_TOOL_IMAGES.has(provider)) return { type: "text", value: "The picture was shown to the user, but this model can't see pictures from tools. Use browser_read instead." };
        if (!data) return { type: "text", value: "(an earlier picture of the page, no longer kept)" };
        return {
          type: "content",
          value: [
            { type: "text", text: `The page at ${o.url}` },
            { type: "image-data", data, mediaType: "image/jpeg" },
          ],
        };
      },
    }),

    browser_console: tool({
      description:
        "Recent console messages, script errors and failed requests of the page open in Gear's browser pane. Check it after changing a web app, and when a page looks wrong.",
      inputSchema: z.object({
        errors_only: z.boolean().optional(),
        clear: z.boolean().optional().describe("Forget them afterwards, so the next call shows only new ones."),
      }),
      needsApproval: asksFirst("browser_console", ctx),
      execute: async ({ errors_only, clear }) => {
        const t = target();
        if (!t) return NO_PAGE;
        try {
          const r = await inPage(t.key, { do: "console", level: errors_only ? "error" : undefined, clear, host: t.host });
          if (r.started) return { note: "Recording starts with the next load of this page. Reload it (browser_open with go: reload), then call this again.", url: r.url };
          return r;
        } catch (e) {
          return { error: String(e) };
        }
      },
    }),
  };
}

export { isLocalHost };
