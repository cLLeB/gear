import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const calls = vi.hoisted(() => ({ files: {} as Record<string, string>, asked: 0 }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: async (_c: string, a: { known: Record<string, string> }) => {
    calls.asked++;
    const all = Object.keys(calls.files);
    return { all, more: false, files: all.filter((p) => a.known[p] !== `${calls.files[p].length}`).map((path) => ({ path, stamp: `${calls.files[path].length}`, text: calls.files[path] })) };
  },
}));
vi.mock("@/modules/workspace", () => ({ currentWorkspaceEnv: () => null }));
vi.mock("../store/chatStore", () => ({ useChatStore: { getState: () => ({ apiKeys: { openai: "k" } }) } }));
vi.mock("../lib/localConfig", () => ({ localModelConfig: () => ({}) }));
const web = vi.hoisted(() => ({ fetch: null as unknown as (u: string, i: RequestInit) => Promise<Response> }));
vi.mock("../lib/proxyFetch", () => ({ proxyFetch: (u: string, i: RequestInit) => web.fetch(u, i), createProxyFetch: () => (u: string, i: RequestInit) => web.fetch(u, i) }));

import { chunk } from "./chunks";
import { indexOf } from "./codeIndex";
import { crawl, linksIn, scopeOf } from "./docs";
import { chooseEmbedder, listEmbedders } from "./embed";
import { fuse, tokens, WordIndex } from "./rank";
import { hashOf, likeness, pack } from "./vectors";

describe("ranking by words", () => {
  it("takes names apart and meets other forms of a word", () => {
    expect(tokens("loadUserSessions")).toEqual(["load", tokens("user")[0], tokens("session")[0], "loadusersessions"]);
    expect(tokens("retrying")[0]).toBe(tokens("retry")[0]);
    expect(tokens("caching")[0]).toBe(tokens("cache")[0]);
    expect(tokens("validation")[0]).toBe(tokens("validate")[0]);
  });
  it("puts the passage about it first, and forgets removed files", () => {
    const i = new WordIndex();
    i.put("a.ts", chunk("a.ts", "export function resizeUpload(file: File) {\n  return shrink(file);\n}"));
    i.put("b.ts", chunk("b.ts", "export function openWindow() {\n  // the file menu\n}"));
    expect(i.search("where are uploads resized", 5)[0].source).toBe("a.ts");
    i.remove("a.ts");
    expect(i.search("uploads resized", 5)).toEqual([]);
    expect(i.size).toBe(1);
  });
  it("joins lists by place", () => {
    expect(fuse([["a", "b", "c"], ["b", "d"]], 2)).toEqual(["b", "a"]);
  });
});

it("cuts before declarations and loses no line", () => {
  const text = Array.from({ length: 6 }, (_, k) => `export function f${k}() {\n${"  step();\n".repeat(20)}}\n`).join("\n");
  const parts = chunk("x.ts", text);
  expect(parts.length).toBeGreaterThan(2);
  for (const p of parts) expect(p.text).toMatch(/^export function/);
  expect(parts.map((p) => p.text).join("\n")).toBe(text.replace(/\n$/, "\n"));
  expect(parts[1].from).toBe(parts[0].to! + 1);
});

it("compares packed vectors as the full ones", () => {
  const q = Float32Array.from([0.6, 0.8, 0]);
  expect(likeness(q, pack(q))).toBeCloseTo(1, 2);
  expect(likeness(q, pack(Float32Array.from([0, 0, 1])))).toBeCloseTo(0, 2);
  expect(hashOf("a")).not.toBe(hashOf("b"));
});

describe("the project index", () => {
  beforeEach(() => chooseEmbedder(null));
  it("reads what changed, skips secrets and hidden files", async () => {
    calls.files = { "src/pay.ts": "export function chargeCard() { retryPayment(); }", ".env": "PAYMENT=1", "secret/pay.ts": "chargeCard payment" };
    const i = indexOf("/w");
    i.hidden = (p) => p.startsWith("secret/");
    const r = await i.search("charge a payment card", 5);
    expect(r.found.map((p) => p.source)).toEqual(["src/pay.ts"]);
    expect(r.meaning).toBe(false);
  });
  it("adds meaning when the user picked a model, and says when that fails", async () => {
    calls.files = { "a.ts": "function purge() { rows.clear(); }", "b.ts": "function paint() { screen.draw(); }", "secret/x.ts": "hidden" };
    const sent: string[] = [];
    web.fetch = async (_u, init) => {
      const { input } = JSON.parse(String(init.body)) as { input: string[] };
      sent.push(...input);
      return Response.json({ data: input.map((t, index) => ({ index, embedding: /purge|delete/.test(t) ? [1, 0] : [0, 1] })) });
    };
    chooseEmbedder({ provider: "openai", model: "text-embedding-3-small" });
    const i = indexOf("/w2");
    i.hidden = (p) => p.startsWith("secret/");
    const r = await i.search("delete everything", 1);
    expect(r).toMatchObject({ meaning: true, found: [{ source: "a.ts" }] });
    expect(sent.join()).not.toContain("hidden");
    // The second question sends only itself.
    sent.length = 0;
    await i.search("draw it", 1);
    expect(sent).toEqual(["draw it"]);
    web.fetch = async () => new Response("no", { status: 401 });
    expect(await i.search("purge", 1)).toMatchObject({ meaning: false, problem: expect.stringContaining("401"), found: [{ source: "a.ts" }] });
  });
  it("offers the embedding models a provider lists", async () => {
    web.fetch = async (u) => (u.includes("openai.com") ? Response.json({ data: [{ id: "gpt-6" }, { id: "text-embedding-9" }] }) : new Response("", { status: 500 }));
    expect(await listEmbedders()).toEqual([{ provider: "openai", model: "text-embedding-9" }]);
  });
});

describe("documentation", () => {
  it("stays in the folder of the first page", () => {
    expect(scopeOf("https://x.dev/docs/intro")).toBe("https://x.dev/docs/");
    expect(scopeOf("https://x.dev/docs")).toBe("https://x.dev/docs/");
    expect(scopeOf("https://x.dev/docs/index.html")).toBe("https://x.dev/docs/");
    expect(linksIn('<a href="/docs/b#x">b</a><a class=q href="../blog">c</a><a href="logo.png">', "https://x.dev/docs/a", "https://x.dev/docs/")).toEqual(["https://x.dev/docs/b"]);
  });
  it("reads every page once", async () => {
    const pages: Record<string, string> = { "/docs/a": "b", "/docs/b": "a" };
    const got: string[] = [];
    const get = (async (u: string) => {
      const p = new URL(u).pathname;
      got.push(p);
      return pages[p] ? new Response(`<title>${p}</title><body><p>${`Page ${p} `.repeat(20)}</p><a href="/docs/${pages[p]}">n</a><a href="/docs/gone">x</a></body>`, { headers: { "content-type": "text/html" } }) : new Response("", { status: 404 });
    }) as unknown as typeof fetch;
    expect((await crawl("https://x.dev/docs/a", undefined, get)).map((p) => p.title)).toEqual(["/docs/a", "/docs/b"]);
    expect(got.sort()).toEqual(["/docs/a", "/docs/b", "/docs/gone"]);
    await expect(crawl("https://x.dev/none", undefined, get)).rejects.toThrow("404");
  });
});
