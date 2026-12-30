import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/appBridge", () => ({ app: () => ({ tabs: () => [], activeTabId: () => 0, openFile: vi.fn() }) }));
vi.mock("@/modules/editor/lib/activeEditor", () => ({ getActiveEditor: () => null }));
vi.mock("../tools/code", () => ({ buildCodeTools: () => ({}) }));
vi.mock("../tools/browser", () => ({ buildBrowserTools: () => ({}) }));
vi.mock("@/modules/preview/lib/agentBrowser", () => ({ hostOf: () => null, isLocalHost: () => false }));
vi.mock("../lib/toolPictures", () => ({ pictureOf: () => null }));

import { answerMcp } from "./ideServer";

describe("Gear's IDE tools for agents", () => {
  it("answers discovery the way MCP 2026-07-28 asks", async () => {
    const r = (await answerMcp({ method: "server/discover" }, "C:/w")) as { result: Record<string, unknown> };
    expect(r.result).toMatchObject({ resultType: "complete", supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, _meta: { "io.modelcontextprotocol/serverInfo": { name: "gear" } } });
  });

  it("lists its tools and runs them", async () => {
    const list = (await answerMcp({ method: "tools/list" }, "C:/w")) as { result: { tools: { name: string; inputSchema: unknown }[] } };
    expect(list.result.tools.map((t) => t.name)).toEqual(["editor_selection", "open_editors", "terminal_output", "debug_state", "debug_evaluate", "android_devices", "android_screenshot", "android_logcat", "android_app", "android_install", "open_file"]);
    expect(list.result.tools[10].inputSchema).toMatchObject({ type: "object", properties: { path: { type: "string" } } });
    const sel = (await answerMcp({ method: "tools/call", params: { name: "editor_selection", arguments: {} } }, "C:/w")) as { result: { content: { text: string }[] } };
    expect(sel.result.content[0].text).toContain("No file is open");
  });

  it("refuses what it doesn't know", async () => {
    expect(await answerMcp({ method: "resources/list" }, null)).toMatchObject({ error: { code: -32601 } });
    expect(await answerMcp({ method: "tools/call", params: { name: "rm_rf" } }, null)).toMatchObject({ error: { code: -32602 } });
  });
});
