// Where synced settings are kept: one file in a private repository of the
// user's own GitHub account, through their `gh` login. GitHub refuses a write
// that is based on an old version, so two computers can't overwrite each other.

import { invoke } from "@tauri-apps/api/core";
import { appCacheDir } from "@tauri-apps/api/path";
import { shellWord } from "@/lib/shellQuote";
import type { CommandOutput } from "@/modules/ai/lib/native";
import { GH_PROBLEM_TEXT, ghProblem } from "@/modules/git-actions/github";
import type { Items } from "./items";

export const REPO = "gear-settings";
const FILE = "settings.json";

export class SyncError extends Error {}

export interface Stored {
  /** GitHub's name for the version read; null when there is none yet. */
  sha: string | null;
  items: Items;
}

type Out = { ok: boolean; stdout: string; status: number | null; error: string };

async function gh(args: string[]): Promise<Out> {
  // Always this computer's own gh, also with a WSL workspace open.
  const out = await invoke<CommandOutput>("shell_run_command", { command: ["gh", ...args].map((a) => shellWord(a)).join(" "), cwd: null, timeoutSecs: 45, workspace: null });
  if (out.truncated) throw new SyncError("The synced settings are too large");
  if (out.exit_code === 0) return { ok: true, stdout: out.stdout, status: 200, error: "" };
  const problem = ghProblem(out.exit_code, out.stderr);
  if (problem === "missing" || problem === "auth") throw new SyncError(`${GH_PROBLEM_TEXT[problem].title}. ${GH_PROBLEM_TEXT[problem].description}`);
  const status = /\(HTTP (\d{3})\)/.exec(out.stderr)?.[1];
  return { ok: false, stdout: out.stdout, status: status ? Number(status) : null, error: (out.stderr || out.stdout).trim().slice(0, 300) || "gh didn't answer" };
}

const must = (o: Out): Out => {
  if (!o.ok) throw new SyncError(o.error);
  return o;
};

export const decode = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
export const encode = (text: string) => {
  let bin = "";
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
};

export async function whoAmI(): Promise<string> {
  const login = must(await gh(["api", "user", "--jq", ".login"])).stdout.trim();
  if (!/^[\w-]+$/.test(login)) throw new SyncError("GitHub didn't say who is signed in");
  return login;
}

/** null when the repository doesn't exist. Refuses one others can read. */
export async function read(login: string): Promise<Stored | null> {
  const repo = await gh(["api", `repos/${login}/${REPO}`, "--jq", ".private"]);
  if (repo.status === 404) return null;
  if (must(repo).stdout.trim() !== "true") throw new SyncError(`${login}/${REPO} on GitHub is public. Make it private to sync settings with it.`);
  const file = await gh(["api", `repos/${login}/${REPO}/contents/${FILE}`]);
  if (file.status === 404) return { sha: null, items: {} };
  const { sha, content } = JSON.parse(must(file).stdout) as { sha: string; content: string };
  let items: unknown;
  try {
    items = (JSON.parse(decode(content)) as { items?: unknown }).items;
  } catch {
    items = null;
  }
  if (!items || typeof items !== "object" || Array.isArray(items)) throw new SyncError(`${FILE} in ${login}/${REPO} isn't a Gear settings file`);
  return { sha, items: items as Items };
}

export async function create(login: string): Promise<void> {
  must(await gh(["repo", "create", `${login}/${REPO}`, "--private", "--description", "My Gear settings, kept in sync between my computers"]));
}

/** The new version's name, or null when someone else wrote in the meantime. */
export async function write(login: string, items: Items, sha: string | null): Promise<string | null> {
  const sorted = Object.fromEntries(Object.entries(items).sort(([a], [b]) => (a < b ? -1 : 1)));
  const body = { message: "Update settings", content: encode(`${JSON.stringify({ version: 1, items: sorted }, null, 2)}\n`), ...(sha ? { sha } : {}) };
  // Too long for a command line.
  const path = `${(await appCacheDir()).replace(/[\\/]+$/, "")}/settings-sync.json`;
  await invoke("fs_write_file", { path, content: JSON.stringify(body), workspace: null, source: "sync", workspaceRoot: null });
  const out = await gh(["api", "--method", "PUT", `repos/${login}/${REPO}/contents/${FILE}`, "--input", path, "--jq", ".content.sha"]);
  if (out.status === 409 || out.status === 422) return null;
  return must(out).stdout.trim();
}
