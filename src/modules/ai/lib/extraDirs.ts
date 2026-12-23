// Folders outside the project that belong to the work: an API next to its
// client, a shared library. The AI may edit in them as it may in the project,
// and follows the rules files at their top.

import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { create } from "zustand";
import { toast } from "sonner";
import { inputBox, quickPick } from "@/modules/quick-pick";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { keyOf, originOf } from "./isolated";
import { native } from "./native";

const KEY = "gear.ai.extraFolders";
type All = Record<string, string[]>;

const load = (): All => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string[]] => Array.isArray(e[1]) && e[1].every((d) => typeof d === "string"))) : {};
  } catch {
    return {};
  }
};
export const useExtraDirs = create<{ all: All }>(() => ({ all: load() }));

/** The extra folders of a project; those of the original when `root` is a copy of it. */
export const extraDirsOf = (root: string | null): string[] => (root ? (useExtraDirs.getState().all[keyOf(originOf(root))] ?? []) : []);

export function setExtraDirs(root: string, dirs: string[]): void {
  // Another window may have changed another project's.
  const all = { ...load(), [keyOf(originOf(root))]: dirs };
  if (!dirs.length) delete all[keyOf(originOf(root))];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* this session only */
  }
  useExtraDirs.setState({ all });
}

/** Lets commands start in them, which outside the home folder has to be allowed first. */
export async function allowExtraDirs(root: string | null): Promise<void> {
  await Promise.all(extraDirsOf(root).map((path) => invoke("workspace_authorize", { path, workspace: currentWorkspaceEnv() }).catch(() => {})));
}

/** An absolute path from what was typed: "../api", "~/code/api" or a whole path. */
export function placeFrom(typed: string, root: string, home: string): string {
  const t = typed.trim().replace(/^(["'])(.*)\1$/, "$2").replace(/\\/g, "/");
  const from = /^~(\/|$)/.test(t) ? `${home}/${t.slice(2)}` : /^(\/|[a-zA-Z]:\/)/.test(t) ? t : `${root}/${t}`;
  const out: string[] = [];
  for (const p of from.replace(/\\/g, "/").split("/")) {
    if (p === ".." && out.length > 1) out.pop();
    else if (p !== "." && p !== ".." && (p || !out.length)) out.push(p);
  }
  return out.join("/") || "/";
}

export async function addDir(typed = "", root: string | null): Promise<void> {
  if (!root) return void toast.error("Open a project folder first");
  const dirs = extraDirsOf(root);
  let text = typed.trim();
  if (!text && dirs.length) {
    const pick = await quickPick<string>([{ label: "Add a folder…", value: "" }, ...dirs.map((d) => ({ label: d, description: "stop using it", value: d }))], { title: "Folders the AI may work in, besides the project" });
    if (pick === undefined) return;
    if (pick) {
      setExtraDirs(root, dirs.filter((d) => d !== pick));
      return void toast.success("The AI asks again before it changes files there", { description: pick });
    }
  }
  text ||= (await inputBox({ title: "Another folder the AI may work in", placeholder: "../api, ~/code/shared or a whole path" })) ?? "";
  if (!text.trim()) return;
  const home = (await homeDir().catch(() => "")).replace(/\\/g, "/").replace(/\/+$/, "");
  const path = placeFrom(text, root.replace(/\\/g, "/").replace(/\/+$/, ""), home);
  const real = ((await native.canonicalize(path).catch(() => null)) ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (!real || !(await native.readDir(real).then(() => true, () => false))) return void toast.error("There is no folder there", { description: path });
  const [r, p, h] = [keyOf(root), keyOf(real), keyOf(home)];
  // Editing without asking in all of the home folder or a drive isn't what is meant.
  if (p === h || (h && h.startsWith(`${p}/`)) || /^([a-z]:)?$/i.test(p)) return void toast.error("That folder holds too much", { description: "Pick the project itself, not the folder around everything." });
  if (r === p || p.startsWith(`${r}/`)) return void toast.info("That is in the project already");
  if (!dirs.some((d) => keyOf(d) === p)) setExtraDirs(root, [...dirs, real]);
  await allowExtraDirs(root);
  const { useAcpStore } = await import("../acp/store");
  toast.success("The AI may work there too", { description: `${real}${useAcpStore.getState().engine === "gear" ? "" : " — from your next chat"}` });
}
