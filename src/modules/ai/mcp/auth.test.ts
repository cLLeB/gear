import { beforeEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ secrets: new Map<string, string>(), opened: [] as string[], calls: [] as { url: string; body: string }[], reply: (_u: string, _b: string): unknown => undefined, back: (_page: URL): string => "" }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: async (u: string) => void world.opened.push(u) }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (v: number) => void = () => {};
  },
  invoke: async (cmd: string, a: { account: string; password: string; onReady: { onmessage: (v: number) => void } }) => {
    if (cmd === "secrets_get") return world.secrets.get(a.account) ?? null;
    if (cmd === "secrets_set") {
      if (a.password.length * 2 > 2560) throw new Error("too long for Windows");
      world.secrets.set(a.account, a.password);
    }
    if (cmd === "secrets_delete") world.secrets.delete(a.account);
    if (cmd === "oauth_callback") {
      a.onReady.onmessage(5555);
      while (!world.opened.length) await new Promise((r) => setTimeout(r, 1));
      return world.back(new URL(world.opened[0]));
    }
  },
}));
vi.mock("../lib/proxyFetch", () => ({
  createProxyFetch: () => async (url: string, init?: { body?: string }) => {
    const body = init?.body ?? "";
    world.calls.push({ url, body });
    const r = world.reply(url, body);
    return new Response(r === undefined ? "no" : JSON.stringify(r), { status: r === undefined ? 404 : 200 });
  },
}));

import { accessToken, challengeOf, codeFrom, coversServer, forgetTokens, isSafeUrl, issuerMetadataUrls, loadTokens, parseChallenge, resourceMetadataUrls, signIn } from "./auth";

const SERVER = "https://mcp.test/v1/mcp";
const issuer = { issuer: "https://auth.test/t1", authorization_endpoint: "https://auth.test/authorize", token_endpoint: "https://auth.test/token", registration_endpoint: "https://auth.test/register", code_challenge_methods_supported: ["S256"] };
const standard = (over: Record<string, unknown> = {}) => (url: string, body: string) => {
  if (url in over) return over[url];
  if (url === "https://mcp.test/.well-known/oauth-protected-resource/v1/mcp") return { resource: SERVER, authorization_servers: ["https://auth.test/t1"], scopes_supported: ["read", "write"] };
  if (url === "https://auth.test/.well-known/openid-configuration/t1") return issuer;
  if (url === "https://auth.test/register") return { client_id: "gear-1" };
  if (url === "https://auth.test/token") return { access_token: body.includes("refresh_token=") ? "second" : `first-${"x".repeat(3000)}`, refresh_token: "r1", expires_in: 3600, token_type: "Bearer" };
};

beforeEach(async () => {
  world.opened = [];
  world.calls = [];
  world.reply = standard();
  world.back = (page) => `code=abc&state=${page.searchParams.get("state")}`;
  await forgetTokens(SERVER);
  world.secrets.clear();
});

it("reads what a server asks for", () => {
  expect(parseChallenge('Bearer error="insufficient_scope", scope="a b", resource_metadata="https://x.test/m"')).toEqual({ metadata: "https://x.test/m", scope: "a b", error: "insufficient_scope" });
  expect(parseChallenge(null)).toEqual({ metadata: undefined, scope: undefined, error: undefined });
});

it("looks in the places the protocol names, in order", () => {
  expect(resourceMetadataUrls(SERVER)).toEqual(["https://mcp.test/.well-known/oauth-protected-resource/v1/mcp", "https://mcp.test/.well-known/oauth-protected-resource"]);
  expect(issuerMetadataUrls("https://a.test/t1")).toEqual(["https://a.test/.well-known/oauth-authorization-server/t1", "https://a.test/.well-known/openid-configuration/t1", "https://a.test/t1/.well-known/openid-configuration"]);
  expect(issuerMetadataUrls("https://a.test")).toHaveLength(2);
});

it("signs in, keeps a long token in pieces and renews it", async () => {
  await signIn({ name: "s", type: "http", url: SERVER, headers: {} }, {});
  const page = new URL(world.opened[0]);
  expect(Object.fromEntries(page.searchParams)).toMatchObject({ client_id: "gear-1", redirect_uri: "http://127.0.0.1:5555/callback", resource: SERVER, scope: "read write", code_challenge_method: "S256" });
  const sent = new URLSearchParams(world.calls.find((c) => c.url.endsWith("/token"))!.body);
  expect(await challengeOf(sent.get("code_verifier")!)).toBe(page.searchParams.get("code_challenge"));
  expect(sent.get("resource")).toBe(SERVER);
  expect(world.secrets.size).toBeGreaterThan(3);
  expect(await accessToken(SERVER)).toMatch(/^first-/);
  // Two calls at once spend the one-time refresh token once.
  world.calls = [];
  expect(await Promise.all([accessToken(SERVER, true), accessToken(SERVER, true)])).toEqual(["second", "second"]);
  expect(world.calls).toHaveLength(1);
  expect((await loadTokens(SERVER))?.access).toBe("second");
  await forgetTokens(SERVER);
  expect(world.secrets.size).toBe(0);
  expect(await accessToken(SERVER)).toBeNull();
});

it("refuses answers and services that can't be trusted", async () => {
  const cfg = { name: "s", type: "http" as const, url: SERVER, headers: {} };
  world.back = () => "code=abc&state=forged";
  await expect(signIn(cfg, {})).rejects.toThrow(/doesn't belong/);
  world.reply = standard({ "https://mcp.test/.well-known/oauth-protected-resource/v1/mcp": { resource: "https://other.test/", authorization_servers: ["https://auth.test/t1"] } });
  await expect(signIn(cfg, {})).rejects.toThrow(/another address/);
  world.reply = standard({ "https://auth.test/.well-known/openid-configuration/t1": { ...issuer, code_challenge_methods_supported: undefined } });
  await expect(signIn(cfg, {})).rejects.toThrow(/PKCE/);
  world.reply = standard({ "https://auth.test/.well-known/openid-configuration/t1": { ...issuer, token_endpoint: "http://auth.test/token" } });
  await expect(signIn(cfg, {})).rejects.toThrow(/unsafe/);
  expect(world.secrets.size).toBe(0);
  expect(() => codeFrom("error=access_denied&state=s", "s")).toThrow(/you said no/);
  expect(() => codeFrom("code=1&state=s&iss=https://evil.test", "s", "https://auth.test")).toThrow(/another sign-in service/);
});

it("addresses: encrypted or on this computer, and only the server's own", () => {
  expect([isSafeUrl("https://a.test"), isSafeUrl("http://localhost:3/x"), isSafeUrl("http://a.test"), isSafeUrl("javascript:alert(1)"), isSafeUrl("https://u:p@a.test")]).toEqual([true, true, false, false, false]);
  expect([coversServer("https://mcp.test", SERVER), coversServer("https://mcp.test/v1", SERVER), coversServer("https://mcp.test/v", SERVER), coversServer("https://mcp.test.evil.com", SERVER)]).toEqual([true, true, false, false]);
});
