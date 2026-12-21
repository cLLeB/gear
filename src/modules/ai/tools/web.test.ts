import { describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
vi.mock("../lib/proxyFetch", () => ({ proxyFetch: (...a: unknown[]) => fetchMock(...a) }));
const envMock = vi.fn(async () => ({}) as Record<string, string>);
vi.mock("@tauri-apps/api/core", () => ({ invoke: () => envMock() }));

import { buildWebFetchTool, buildWebSearchTool, htmlToText, parseBingRss, parseDuckDuckGo, relevant } from "./web";

describe("htmlToText", () => {
  it("keeps headings, links and code, drops scripts and navigation", () => {
    const html = `<html><head><title>Docs &amp; API</title><script>x()</script></head><body>
      <nav><a href="/home">Home</a></nav>
      <main><h2>Install</h2><p>Run <code>npm i x</code> then see <a href="/guide">the guide</a>.</p>
      <pre><span>const a = 1;</span></pre><ul><li>one</li><li>two</li></ul></main></body></html>`;
    const { title, text } = htmlToText(html, "https://x.test/docs/");
    expect(title).toBe("Docs & API");
    expect(text).toContain("## Install");
    expect(text).toContain("Run `npm i x` then see [the guide](https://x.test/guide).");
    expect(text).toContain("```\nconst a = 1;\n```");
    expect(text).toContain("- one");
    expect(text).not.toContain("x()");
    expect(text).not.toContain("Home");
  });
});

describe("parseDuckDuckGo", () => {
  it("unwraps redirect links and pairs snippets with their result", () => {
    const html = `
      <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.test%2Fone&amp;rut=1">First <b>hit</b></a>
      <a class="result__snippet" href="#">About &quot;one&quot;</a>
      <a rel="nofollow" class="result__a" href="https://b.test/two">Second</a>`;
    expect(parseDuckDuckGo(html)).toEqual([
      { title: "First hit", url: "https://a.test/one", snippet: 'About "one"' },
      { title: "Second", url: "https://b.test/two", snippet: "" },
    ]);
  });
});

describe("relevant", () => {
  it("drops filler results that share no word with the query", () => {
    const r = [
      { title: "MSN", snippet: "Free online games", url: "https://msn.com" },
      { title: "Window state plugin", snippet: "", url: "https://v2.tauri.app/plugin/window-state/" },
    ];
    expect(relevant("how to save tauri window state", r).map((x) => x.title)).toEqual(["Window state plugin"]);
  });
});

describe("parseBingRss", () => {
  it("reads items and skips ones without a web link", () => {
    const xml = `<rss><channel><title>Bing</title>
      <item><title>Tauri &amp; windows</title><link>https://v2.tauri.app/plugin/window-state/</link><description>Save window size.</description></item>
      <item><title>Bad</title><link>javascript:x</link><description></description></item></channel></rss>`;
    expect(parseBingRss(xml)).toEqual([{ title: "Tauri & windows", url: "https://v2.tauri.app/plugin/window-state/", snippet: "Save window size." }]);
  });
});

describe("web_fetch", () => {
  const opts = { toolCallId: "t", messages: [] } as never;

  it("asks once per site, then reads pages there freely", async () => {
    const { web_fetch } = buildWebFetchTool(() => "s1");
    const needs = web_fetch.needsApproval as unknown as (i: { url: string }, o: never) => Promise<boolean>;
    expect(await needs({ url: "https://docs.test/a" }, opts)).toBe(true);
    fetchMock.mockResolvedValueOnce(new Response("<title>A</title><p>hello</p>", { headers: { "content-type": "text/html" } }));
    const out = await web_fetch.execute!({ url: "https://docs.test/a" }, opts);
    expect(out).toMatchObject({ title: "A", content: "hello" });
    expect(await needs({ url: "https://docs.test/b" }, opts)).toBe(false);
    expect(await needs({ url: "https://other.test/" }, opts)).toBe(true);
    expect(await needs({ url: "file:///etc/passwd" }, opts)).toBe(true);
  });

  it("pages through long text", async () => {
    const { web_fetch } = buildWebFetchTool(() => "s2");
    fetchMock.mockResolvedValueOnce(new Response("x".repeat(70_000), { headers: { "content-type": "text/plain" } }));
    const out = (await web_fetch.execute!({ url: "https://t.test/big.txt" }, opts)) as { truncated?: boolean; nextOffset?: number; content: string };
    expect(out.content).toHaveLength(60_000);
    expect(out).toMatchObject({ truncated: true, nextOffset: 60_000 });
  });

  it("refuses binary content", async () => {
    const { web_fetch } = buildWebFetchTool(() => "s3");
    fetchMock.mockResolvedValueOnce(new Response("%PDF", { headers: { "content-type": "application/pdf" } }));
    expect(await web_fetch.execute!({ url: "https://t.test/a.pdf" }, opts)).toMatchObject({ error: expect.stringMatching(/not a text page/) });
  });
});

describe("web_search without a provider search tool", () => {
  const opts = { toolCallId: "t", messages: [] } as never;

  it("uses Brave Search when BRAVE_API_KEY is set", async () => {
    envMock.mockResolvedValueOnce({ BRAVE_API_KEY: "k" });
    fetchMock.mockResolvedValueOnce(Response.json({ web: { results: [{ title: "<b>Vitest</b> mocking", url: "https://vitest.dev/guide/mocking", description: "vi.mock" }] } }));
    const { web_search } = await buildWebSearchTool("mistral");
    const out = await web_search.execute!({ query: "vitest mock" }, opts);
    expect(out).toEqual({ query: "vitest mock", source: "Brave Search", results: [{ title: "Vitest mocking", url: "https://vitest.dev/guide/mocking", snippet: "vi.mock" }] });
    expect(String(fetchMock.mock.calls[fetchMock.mock.calls.length - 1]?.[0])).toContain("api.search.brave.com");
  });

  it("falls back to keyless sources and explains an empty result", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<rss></rss>")).mockResolvedValueOnce(new Response("", { status: 202 }));
    const { web_search } = await buildWebSearchTool("mistral");
    const out = (await web_search.execute!({ query: "nothing here" }, opts)) as { results: unknown[]; note: string };
    expect(out.results).toEqual([]);
    expect(out.note).toMatch(/BRAVE_API_KEY/);
  });
});
