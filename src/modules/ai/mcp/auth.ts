// Signing in to remote MCP servers the way the protocol asks for it: find the
// server's sign-in service, register Gear there, send the user to its page in
// the browser, and keep the token in the system's keychain.

import { Channel, invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { KEYRING_SERVICE } from "../config";
import { createProxyFetch } from "../lib/proxyFetch";
import type { McpServerConfig } from "./config";

export type HttpServer = Extract<McpServerConfig, { type: "http" }>;

export interface Challenge {
  metadata?: string;
  scope?: string;
  error?: string;
}

/** What a 401's or 403's WWW-Authenticate header asks for. */
export function parseChallenge(header: string | null): Challenge {
  const get = (name: string) => {
    const m = new RegExp(`(?:^|[\\s,])${name}\\s*=\\s*(?:"([^"]*)"|([^\\s,]+))`, "i").exec(header ?? "");
    return m ? (m[1] ?? m[2]) : undefined;
  };
  return { metadata: get("resource_metadata"), scope: get("scope"), error: get("error") };
}

const insert = (url: string, name: string, path = true): string => {
  const u = new URL(url);
  const p = u.pathname.replace(/\/+$/, "");
  return `${u.origin}/.well-known/${name}${path ? p : ""}`;
};
const unique = (list: string[]) => [...new Set(list)];

/** Where a server's metadata may be, in the order the protocol gives. */
export const resourceMetadataUrls = (server: string) => unique([insert(server, "oauth-protected-resource"), insert(server, "oauth-protected-resource", false)]);
export const issuerMetadataUrls = (issuer: string) =>
  unique([insert(issuer, "oauth-authorization-server"), insert(issuer, "openid-configuration"), `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`]);

/** The server's own address as its sign-in service knows it. */
export function canonical(url: string): string {
  const u = new URL(url);
  u.hash = "";
  return u.toString().replace(/\/$/, "");
}

const loopback = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";
/** Tokens and sign-in pages only travel encrypted, except on this computer. */
export function isSafeUrl(url: unknown): url is string {
  try {
    const u = new URL(String(url));
    return !u.username && !u.password && (u.protocol === "https:" || (u.protocol === "http:" && loopback(u.hostname)));
  } catch {
    return false;
  }
}

/** Metadata for one server must not send its tokens somewhere else. */
export function coversServer(resource: string, server: string): boolean {
  try {
    const r = new URL(resource);
    const s = new URL(server);
    const path = r.pathname.replace(/\/+$/, "");
    return r.origin === s.origin && (path === "" || s.pathname === path || s.pathname.startsWith(`${path}/`));
  } catch {
    return false;
  }
}

interface IssuerMetadata {
  issuer?: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  code_challenge_methods_supported?: string[];
  authorization_response_iss_parameter_supported?: boolean;
}

export interface Tokens {
  access: string;
  refresh?: string;
  /** ms since the epoch. */
  expires?: number;
  scope?: string;
  resource: string;
  tokenEndpoint: string;
  clientId: string;
  clientSecret?: string;
}

const http = createProxyFetch({ allowPrivateNetwork: true });

async function getJson<T>(url: string): Promise<T | null> {
  if (!isSafeUrl(url)) return null;
  const r = await http(url, { headers: { accept: "application/json" } }).catch(() => null);
  return r?.ok ? ((await r.json().catch(() => null)) as T | null) : null;
}

export async function discover(server: string, challenge: Challenge): Promise<{ issuer: IssuerMetadata; resource: string; scope?: string }> {
  let resource = canonical(server);
  let scopes: string[] | undefined;
  let issuerUrl: string | undefined;
  // The address in the header has to be the server's own.
  const urls = challenge.metadata && isSafeUrl(challenge.metadata) && new URL(challenge.metadata).origin === new URL(server).origin ? [challenge.metadata] : resourceMetadataUrls(server);
  for (const url of urls) {
    const m = await getJson<{ resource?: string; authorization_servers?: string[]; scopes_supported?: string[] }>(url);
    if (!m?.authorization_servers?.length) continue;
    if (m.resource && !coversServer(m.resource, server)) throw new Error("the server's sign-in details are for another address");
    if (m.resource) resource = m.resource;
    issuerUrl = m.authorization_servers[0];
    scopes = m.scopes_supported;
    break;
  }
  // Older servers are their own sign-in service.
  issuerUrl ??= new URL(server).origin;
  if (!isSafeUrl(issuerUrl)) throw new Error("the server's sign-in service has no safe address");
  let issuer: IssuerMetadata | null = null;
  for (const url of issuerMetadataUrls(issuerUrl)) {
    issuer = await getJson<IssuerMetadata>(url);
    if (issuer?.authorization_endpoint && issuer.token_endpoint) break;
    issuer = null;
  }
  if (!issuer) throw new Error("this server doesn't say how to sign in; add its token under \"headers\" in the config instead");
  if (issuer.issuer && issuer.issuer.replace(/\/$/, "") !== issuerUrl.replace(/\/$/, "")) throw new Error("the sign-in service gives a different name than expected");
  if (![issuer.authorization_endpoint, issuer.token_endpoint, issuer.registration_endpoint ?? issuer.token_endpoint].every(isSafeUrl)) throw new Error("the sign-in service has an unsafe address");
  if (!issuer.code_challenge_methods_supported?.includes("S256")) throw new Error("the sign-in service doesn't support the protection Gear needs (PKCE)");
  return { issuer, resource, scope: challenge.scope ?? (scopes?.length ? scopes.join(" ") : undefined) };
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const randomText = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export const challengeOf = async (verifier: string) => b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));

async function register(endpoint: string, redirect: string, scope?: string): Promise<{ clientId: string; clientSecret?: string }> {
  const r = await http(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ client_name: "Gear", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", application_type: "native", ...(scope ? { scope } : {}) }),
  });
  const v = (await r.json().catch(() => ({}))) as { client_id?: string; client_secret?: string; error_description?: string };
  if (!r.ok || !v.client_id) throw new Error(`Gear couldn't register with the sign-in service${v.error_description ? `: ${v.error_description}` : ` (HTTP ${r.status})`}`);
  return { clientId: v.client_id, clientSecret: v.client_secret };
}

async function askToken(endpoint: string, form: Record<string, string>, secret?: string): Promise<{ access_token: string; refresh_token?: string; expires_in?: number; scope?: string }> {
  const r = await http(endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ ...form, ...(secret ? { client_secret: secret } : {}) }).toString(),
  });
  const v = (await r.json().catch(() => ({}))) as { access_token?: string; token_type?: string; error?: string; error_description?: string };
  if (!r.ok || !v.access_token) throw new Error(v.error_description || v.error || `the sign-in service answered HTTP ${r.status}`);
  if (v.token_type && v.token_type.toLowerCase() !== "bearer") throw new Error("the sign-in service gave a kind of token Gear can't use");
  return v as { access_token: string };
}

/** The code in the browser's answer, once it is sure to belong to this sign-in. */
export function codeFrom(query: string, state: string, issuer?: string): string {
  const q = new URLSearchParams(query);
  if (q.get("state") !== state) throw new Error("the answer doesn't belong to this sign-in");
  const iss = q.get("iss");
  if (iss && issuer && iss !== issuer) throw new Error("the answer came from another sign-in service");
  if (q.get("error")) throw new Error(q.get("error") === "access_denied" ? "you said no on the sign-in page" : q.get("error_description") || String(q.get("error")));
  const code = q.get("code");
  if (!code) throw new Error("the sign-in page gave no code");
  return code;
}

const running = new Map<string, string>();
export const cancelSignIn = (server: string) => void invoke("oauth_cancel", { id: running.get(server) ?? "" }).catch(() => {});

export async function signIn(cfg: HttpServer, challenge: Challenge): Promise<void> {
  if (running.has(cfg.url)) throw new Error("already waiting for you in the browser");
  const id = randomText(8);
  running.set(cfg.url, id);
  try {
    const { issuer, resource, scope } = await discover(cfg.url, challenge);
    const wanted = cfg.oauth?.scopes ?? scope;
    let ready: (port: number) => void = () => {};
    const port = new Promise<number>((r) => {
      ready = r;
    });
    const channel = new Channel<number>();
    channel.onmessage = (p) => ready(p);
    const back = invoke<string>("oauth_callback", { id, port: cfg.oauth?.callbackPort ?? 0, onReady: channel });
    // The wait fails first when the port can't be used.
    const redirect = `http://${cfg.oauth?.callbackPort ? "localhost" : "127.0.0.1"}:${await Promise.race([port, back.then(() => 0)])}/callback`;
    let client: { clientId: string; clientSecret?: string };
    try {
      if (cfg.oauth?.clientId) client = { clientId: cfg.oauth.clientId, clientSecret: cfg.oauth.clientSecret };
      else if (issuer.registration_endpoint) client = await register(issuer.registration_endpoint, redirect, wanted);
      else throw new Error('this server needs an app of your own: create one on its site and put its id under "oauth": { "clientId": … } in the config');
    } catch (e) {
      void invoke("oauth_cancel", { id }).catch(() => {});
      void back.catch(() => {});
      throw e;
    }
    const verifier = randomText(48);
    const state = randomText();
    const page = new URL(issuer.authorization_endpoint);
    for (const [k, v] of Object.entries({ response_type: "code", client_id: client.clientId, redirect_uri: redirect, state, code_challenge: await challengeOf(verifier), code_challenge_method: "S256", resource, ...(wanted ? { scope: wanted } : {}) })) page.searchParams.set(k, v);
    await openUrl(page.toString());
    const code = codeFrom(await back, state, issuer.issuer);
    const t = await askToken(issuer.token_endpoint, { grant_type: "authorization_code", code, redirect_uri: redirect, client_id: client.clientId, code_verifier: verifier, resource }, client.clientSecret);
    await saveTokens(cfg.url, toTokens(t, { resource, tokenEndpoint: issuer.token_endpoint, clientId: client.clientId, clientSecret: client.clientSecret, scope: wanted }));
  } finally {
    running.delete(cfg.url);
  }
}

const toTokens = (t: { access_token: string; refresh_token?: string; expires_in?: number; scope?: string }, rest: Omit<Tokens, "access">): Tokens => ({
  ...rest,
  access: t.access_token,
  refresh: t.refresh_token ?? rest.refresh,
  expires: t.expires_in ? Date.now() + t.expires_in * 1000 : undefined,
  scope: t.scope ?? rest.scope,
});

// ── keeping them ──────────────────────────────────────────────────────────

const cache = new Map<string, Tokens | null>();
const account = (server: string, part: number) => `mcp-token:${canonical(server)}#${part}`;
/** Windows keeps at most 2,560 bytes per entry, less than many tokens. */
const PIECE = 1000;
const MAX_PIECES = 24;

async function saveTokens(server: string, t: Tokens): Promise<void> {
  const text = JSON.stringify(t);
  const pieces = Math.ceil(text.length / PIECE);
  if (pieces > MAX_PIECES) throw new Error("the sign-in service gave a token too long to keep");
  await forgetTokens(server);
  for (let i = 0; i < pieces; i++) await invoke("secrets_set", { service: KEYRING_SERVICE, account: account(server, i), password: `${pieces}:${text.slice(i * PIECE, (i + 1) * PIECE)}` });
  cache.set(server, t);
}

export async function loadTokens(server: string): Promise<Tokens | null> {
  if (cache.has(server)) return cache.get(server) ?? null;
  const read = (i: number) => invoke<string | null>("secrets_get", { service: KEYRING_SERVICE, account: account(server, i) }).catch(() => null);
  let t: Tokens | null = null;
  const first = await read(0);
  const n = Number(first?.split(":", 1)[0]);
  if (first && n >= 1 && n <= MAX_PIECES) {
    const rest = await Promise.all(Array.from({ length: n - 1 }, (_, i) => read(i + 1)));
    try {
      t = JSON.parse([first, ...rest].map((p) => (p ?? "").slice((p ?? "").indexOf(":") + 1)).join("")) as Tokens;
    } catch {
      t = null;
    }
  }
  cache.set(server, t);
  return t;
}

export async function forgetTokens(server: string): Promise<void> {
  const first = await invoke<string | null>("secrets_get", { service: KEYRING_SERVICE, account: account(server, 0) }).catch(() => null);
  const n = Math.min(MAX_PIECES, Number(first?.split(":", 1)[0]) || 0);
  for (let i = 0; i < n; i++) await invoke("secrets_delete", { service: KEYRING_SERVICE, account: account(server, i) }).catch(() => {});
  cache.set(server, null);
}

const refreshing = new Map<string, Promise<Tokens | null>>();
/** A token that should work now, renewed when it is about to run out (or `renew` says it no longer works). */
export async function accessToken(server: string, renew = false): Promise<string | null> {
  const t = await loadTokens(server);
  if (!t) return null;
  if (!renew && (!t.expires || t.expires - Date.now() > 60_000)) return t.access;
  if (!t.refresh) return renew ? null : t.access;
  // Refresh tokens are often good for one use: everyone waits for the same renewal.
  let p = refreshing.get(server);
  if (!p) {
    p = askToken(t.tokenEndpoint, { grant_type: "refresh_token", refresh_token: t.refresh, client_id: t.clientId, resource: t.resource }, t.clientSecret)
      .then(async (n) => {
        const next = toTokens(n, t);
        await saveTokens(server, next);
        return next;
      })
      .catch(() => null)
      .finally(() => refreshing.delete(server));
    refreshing.set(server, p);
  }
  return (await p)?.access ?? null;
}
