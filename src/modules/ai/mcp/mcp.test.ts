import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "/home/u" }));

import { readRpcResponse, resultToModel } from "./client";
import { expandVars, mergeServers, parseMcpConfig, toolName } from "./config";
import { configPaths, normalizeSchema } from "./manager";

describe("parseMcpConfig", () => {
  it("reads local and remote servers in the .mcp.json format", () => {
    const { servers, problems } = parseMcpConfig(
      JSON.stringify({
        mcpServers: {
          files: { command: "npx", args: ["-y", "srv", "${HOME}"], env: { TOKEN: "${TOK:-none}" } },
          gh: { type: "http", url: "https://x.test/mcp", headers: { Authorization: "Bearer ${GH}" } },
          off: { command: "x", disabled: true },
          bad: { args: [] },
        },
      }),
      { HOME: "/h", GH: "abc" },
    );
    expect(servers).toEqual([
      { name: "files", type: "stdio", command: "npx", args: ["-y", "srv", "/h"], env: { TOKEN: "none" }, cwd: undefined, disabled: false },
      { name: "gh", type: "http", url: "https://x.test/mcp", headers: { Authorization: "Bearer abc" }, disabled: false },
      { name: "off", type: "stdio", command: "x", args: [], env: {}, cwd: undefined, disabled: true },
    ]);
    expect(problems).toEqual(['bad: needs "command" (local server) or "url" (remote server)']);
  });

  it("reports bad JSON instead of throwing", () => {
    expect(parseMcpConfig("{").servers).toEqual([]);
    expect(parseMcpConfig("{").problems[0]).toMatch(/not valid JSON/);
  });

  it("lets later files override servers by name", () => {
    const a = parseMcpConfig('{"mcpServers":{"s":{"command":"a"}}}').servers;
    const b = parseMcpConfig('{"mcpServers":{"s":{"command":"b"}}}').servers;
    expect(mergeServers(a, b).map((s) => (s as { command: string }).command)).toEqual(["b"]);
  });

  it("expands variables with defaults", () => {
    expect(expandVars("${A}-${B:-x}-${C}", { A: "1" })).toBe("1-x-");
  });
});

describe("tool names and schemas", () => {
  it("builds API-safe tool names", () => {
    expect(toolName("my server", "get.issue")).toBe("mcp__my_server__get_issue");
    expect(toolName("s", "x".repeat(100))).toHaveLength(64);
  });
  it("gives every schema an object type", () => {
    expect(normalizeSchema(undefined)).toEqual({ type: "object", properties: {} });
    expect(normalizeSchema({ $schema: "x", type: "object", properties: { a: { type: "string" } } })).toEqual({
      type: "object",
      properties: { a: { type: "string" } },
    });
  });
  it("reads the user config first and workspace files last", async () => {
    expect(await configPaths("C:\\w\\")).toEqual(["/home/u/.gear/mcp.json", "C:/w/.gear/mcp.json", "C:/w/.mcp.json"]);
  });
});

describe("streamable HTTP responses", () => {
  it("reads a JSON body", async () => {
    const res = new Response('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}', { headers: { "content-type": "application/json" } });
    expect((await readRpcResponse(res, 1))?.result).toEqual({ ok: true });
  });
  it("finds the matching response in an SSE stream", async () => {
    const body = [
      'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\n\n',
      'data: {"jsonrpc":"2.0","id":7,\r\ndata: "result":{"v":2}}\r\n\r\n',
    ].join("");
    const res = new Response(body, { headers: { "content-type": "text/event-stream" } });
    expect((await readRpcResponse(res, 7))?.result).toEqual({ v: 2 });
  });
  it("returns nothing for an accepted notification", async () => {
    expect(await readRpcResponse(new Response(null, { status: 202 }), undefined)).toBeNull();
  });
});

describe("resultToModel", () => {
  it("joins text and marks errors", () => {
    expect(resultToModel({ content: [{ type: "text", text: "a" }, { type: "image", mimeType: "image/png" }] })).toEqual({
      content: "a\n\n[image image/png omitted]",
    });
    expect(resultToModel({ isError: true, content: [{ type: "text", text: "boom" }] })).toEqual({ error: "boom", content: "boom" });
    expect(resultToModel({ structuredContent: { n: 1 } })).toEqual({ content: '{"n":1}' });
  });
});
