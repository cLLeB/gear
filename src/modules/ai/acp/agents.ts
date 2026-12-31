// Coding agents Gear can run through the Agent Client Protocol. Each signs
// in with the user's own account — a Claude Pro/Max plan, ChatGPT, or a
// Google account — so they work without an API key.

import { invoke } from "@tauri-apps/api/core";

export type EngineId = "gear" | "claude" | "codex" | "gemini";
export type AgentId = Exclude<EngineId, "gear">;

export interface AgentDef {
  id: AgentId;
  name: string;
  /** Who pays: shown next to the name. */
  plan: string;
  /** The CLI whose presence (and sign-in) the agent relies on. */
  cli: string;
  /** How to start it speaking ACP. */
  launch: { program: string; args: string[] };
  /** Used when npm can't get the latest adapter: offline, or the one it would replace is in use by another chat. */
  fallback?: string[];
  /** The npm package `launch` runs through npx, so a copy already downloaded can start without it. */
  adapter?: string;
  /** Set for the agent's process. */
  env?: Record<string, string>;
  install: string;
  signIn: string;
  /** The command that carries on one of its sessions in a terminal. */
  resume?: (sessionId: string) => string;
}

export const AGENTS: AgentDef[] = [
  {
    id: "claude",
    name: "Claude Code",
    plan: "Claude Pro / Max",
    cli: "claude",
    launch: { program: "npx", args: ["-y", "@agentclientprotocol/claude-agent-acp@latest"] },
    fallback: ["-y", "@agentclientprotocol/claude-agent-acp@*"],
    adapter: "@agentclientprotocol/claude-agent-acp",
    // Run through the SDK, Claude Code leaves out its task list; with it, the
    // adapter sends the list as a plan Gear shows, as Claude Code's terminal does.
    env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "1" },
    install: "npm install -g @anthropic-ai/claude-code",
    signIn: "claude",
    resume: (id) => `claude --resume ${id}`,
  },
  {
    id: "codex",
    name: "Codex",
    plan: "ChatGPT Plus / Pro",
    cli: "codex",
    launch: { program: "npx", args: ["-y", "@agentclientprotocol/codex-acp@latest"] },
    fallback: ["-y", "@agentclientprotocol/codex-acp@*"],
    adapter: "@agentclientprotocol/codex-acp",
    install: "npm install -g @openai/codex",
    signIn: "codex login",
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    plan: "Google account",
    cli: "gemini",
    launch: { program: "gemini", args: ["--acp"] },
    install: "npm install -g @google/gemini-cli",
    signIn: "gemini",
  },
];

export const agentDef = (id: AgentId): AgentDef => AGENTS.find((a) => a.id === id) as AgentDef;

export type Availability = Record<AgentId, { installed: boolean; launcher: boolean }>;

let cached: Promise<Availability> | null = null;

/** Which agents are installed (and whether npx is there to start the adapters). Cached; pass `refresh` after installing. */
export function detectAgents(refresh = false): Promise<Availability> {
  if (cached && !refresh) return cached;
  const programs = [...new Set(AGENTS.flatMap((a) => [a.cli, a.launch.program]))];
  cached = invoke<Record<string, string | null>>("acp_detect", { programs })
    .then((found) => Object.fromEntries(AGENTS.map((a) => [a.id, { installed: !!found[a.cli], launcher: !!found[a.launch.program] }])) as Availability)
    .catch(() => Object.fromEntries(AGENTS.map((a) => [a.id, { installed: false, launcher: false }])) as Availability);
  return cached;
}

/** The first installed agent, for a sensible default. */
export async function firstInstalled(): Promise<AgentId | null> {
  const a = await detectAgents();
  return AGENTS.find((d) => a[d.id].installed && a[d.id].launcher)?.id ?? null;
}

// Starting an adapter through npx costs several seconds each time (npm loads
// and asks the registry). Once npx has downloaded it, Gear runs its script
// with node directly, and goes through npx again only to get a newer version,
// looked up at most once a day.

const LATEST_KEY = (pkg: string) => `gear.ai.adapterLatest.${pkg}`;
const DAY_MS = 24 * 60 * 60 * 1000;

/** True when version `a` is newer than `b` ("0.12.0" > "0.11.3"; a pre-release is below its release). */
export function newerVersion(a: string, b: string): boolean {
  const key = (v: string) => {
    const [core, pre] = v.trim().replace(/^v/, "").split("-", 2);
    const n = core.split(".").map((x) => Number.parseInt(x, 10) || 0);
    return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0, pre === undefined ? 1 : 0];
  };
  const x = key(a);
  const y = key(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

function knownLatest(pkg: string): { version: string; at: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(LATEST_KEY(pkg)) ?? "null");
    return v && typeof v.version === "string" && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}

let checking: Promise<void> | null = null;

/** Asks npm for the adapter's latest version, at most once a day, for the next start. */
function checkLatest(pkg: string): void {
  const known = knownLatest(pkg);
  if (checking || (known && Date.now() - known.at < DAY_MS)) return;
  checking = (async () => {
    try {
      const { proxyFetch } = await import("../lib/proxyFetch");
      const r = await proxyFetch(`https://registry.npmjs.org/${pkg}/latest`);
      const version = r.ok ? ((await r.json()) as { version?: unknown }).version : null;
      if (typeof version === "string") localStorage.setItem(LATEST_KEY(pkg), JSON.stringify({ version, at: Date.now() }));
    } catch {
      /* offline: the copy there is fine */
    } finally {
      checking = null;
    }
  })();
}

/** How to start the agent's adapter without npx, or null to go through npx (nothing downloaded yet, or an update is out). */
export async function directLaunch(def: AgentDef): Promise<{ program: string; args: string[] } | null> {
  if (!def.adapter) return null;
  const found = await invoke<{ entry: string; version: string } | null>("acp_installed", { package: def.adapter }).catch(() => null);
  checkLatest(def.adapter);
  if (!found) return null;
  const latest = knownLatest(def.adapter);
  if (latest && newerVersion(latest.version, found.version)) return null;
  return { program: "node", args: [found.entry] };
}
