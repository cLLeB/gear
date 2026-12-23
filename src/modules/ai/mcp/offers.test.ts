import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "/home/u" }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../lib/native", () => ({ native: {} }));
vi.mock("@/app/appBridge", () => ({ app: () => ({}) }));

import { pictureOf } from "../lib/toolPictures";
import { resultToModel, rootOf } from "./client";
import { codexServers, serversIn, toGear } from "./importServers";
import { promptArgs } from "./manager";

it("pictures in a result are kept by id, not in the chat", () => {
  const r = resultToModel({ content: [{ type: "text", text: "a chart" }, { type: "image", data: "AAAA", mimeType: "image/png" }] });
  expect(r.content).toBe("a chart");
  expect(JSON.stringify(r)).not.toContain("AAAA");
  expect(pictureOf(r.pictures![0])).toEqual({ data: "AAAA", mediaType: "image/png" });
  expect(resultToModel({ content: [{ type: "image", data: "x", mimeType: "image/tiff" }] })).toEqual({ content: "[image image/tiff omitted]" });
});

it("typed words become a prompt's arguments", () => {
  const p = { name: "p", arguments: [{ name: "file", required: true }, { name: "why" }] };
  expect(promptArgs(p, '"my file.ts" because it is slow')).toEqual({ file: "my file.ts", why: "because it is slow" });
  expect(promptArgs(p, "")).toEqual({});
  expect(promptArgs({ name: "none" }, "x y")).toEqual({});
});

it("folders as addresses", () => {
  expect(rootOf("C:\\Users\\me\\my app").uri).toBe("file:///C:/Users/me/my%20app");
  expect(rootOf("/home/me/app/")).toEqual({ uri: "file:///home/me/app", name: "app" });
});

it("reads Codex's config", () => {
  const t = codexServers(`model = "x"
[mcp_servers.docs]
command = "npx"   # runs it
args = [
  "-y",
  "docs, v2",  # with a comma
]
env = { TOKEN = "a=b", "X-Y" = 'c' }
[mcp_servers."my server".env]
KEY = "v"
[mcp_servers.remote]
url = "https://x.test/mcp"
bearer_token_env_var = "TOK"
[other]
command = "no"`);
  expect(t.docs).toEqual({ command: "npx", args: ["-y", "docs, v2"], env: { TOKEN: "a=b", "X-Y": "c" } });
  expect(t["my server"]).toEqual({ env: { KEY: "v" } });
  expect(toGear(t.remote)).toEqual({ type: "http", url: "https://x.test/mcp", headers: { Authorization: "Bearer ${TOK}" } });
  expect(Object.keys(t)).toHaveLength(3);
});

it("reads the other apps' formats, and leaves what can't work", () => {
  const claude = JSON.stringify({ mcpServers: { a: { command: "x" } }, projects: { "C:\\w": { mcpServers: { b: { command: "y" } } }, "/other": { mcpServers: { c: { command: "z" } } } } });
  expect(Object.keys(serversIn(claude, "x.json", "c:/w"))).toEqual(["a", "b"]);
  const code = serversIn('{ // comment\n "servers": { "g": { "type":"http","url":"https://g.test","headers":{"A":"${env:TOK}"} }, "h": { "command":"n","env":{"K":"${input:key}"} } }, }', "mcp.json", null);
  expect(toGear(code.g)).toEqual({ type: "http", url: "https://g.test", headers: { A: "${TOK}" } });
  expect(toGear(code.h)).toBeNull();
  expect(toGear({ httpUrl: "https://m.test" })).toEqual({ type: "http", url: "https://m.test" });
  expect(toGear({ command: { path: "z", args: ["1"] } })).toEqual({ command: "z", args: ["1"] });
  expect(serversIn("not json", "a.json", null)).toEqual({});
});
