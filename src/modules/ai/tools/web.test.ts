import { describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
vi.mock("../lib/proxyFetch", () => ({ proxyFetch: (...a: unknown[]) => fetchMock(...a) }));

import { buildWebFetchTool, htmlToText, parseDuckDuckGo } from "./web";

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
