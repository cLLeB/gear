// Copies of the project for agents that work side by side: made from the last
// commit, reviewed, brought over as uncommitted changes, thrown away.

import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { toast } from "sonner";
import { openCompare } from "@/modules/compare/CompareDialog";
import { type GitResult, git } from "@/modules/git-actions/gitCli";
import { confirmPick, quickPick } from "@/modules/quick-pick";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { useChatStore } from "../store/chatStore";
import { isBusyRun } from "../store/runsStore";
import { native } from "./native";
import { isTrusted, trust } from "./projectTrust";
import type { SessionMeta } from "./sessions";

const slash = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
const IDENTITY = ["-c", "user.name=Gear", "-c", "user.email=gear@localhost", "-c", "commit.gpgsign=false"];
const MAX_EXTRA = 200;

export const slugOf = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "") || "agent";

/** Commands that prepare a copy, from Gear's settings file or Cursor's. */
export function setupCommands(gear: string | null, cursor: string | null, windows: boolean): string[] {
  const parse = (t: string | null): Record<string, unknown> => {
    try {
      const v: unknown = JSON.parse(t ?? "{}");
      return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const list = (v: unknown): string[] => (typeof v === "string" && v.trim() ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : []);
  const own = list((parse(gear).worktree as Record<string, unknown> | undefined)?.setup);
  if (own.length) return own;
  const c = parse(cursor);
  return list(c[windows ? "setup-worktree-windows" : "setup-worktree-unix"] ?? c["setup-worktree"]);
}

const read = (path: string) => native.readFile(path).then((r) => (r.kind === "text" ? r.content : null), () => null);

/** Makes the copy, with the files `.worktreeinclude` names; null when that isn't possible (the user was told). */
export async function makeCopy(root: string, title: string): Promise<Pick<SessionMeta, "root" | "copy"> | null> {
  const fail = (description: string) => {
    toast.error("Couldn't make a copy of the project", { description });
    return null;
  };
  if (currentWorkspaceEnv().kind !== "local") return fail("Copies work for folders on this computer only.");
  const top = await git(root, ["rev-parse", "--show-toplevel", "HEAD"]);
  if (!top.ok) return fail(/not a git/i.test(top.stderr) ? "This folder isn't a git repository. Agents need one to work side by side." : "The repository needs at least one commit.");
  const [repo, base] = top.stdout.trim().split(/\r?\n/).map((l) => l.trim());
  const id = Math.random().toString(36).slice(2, 7);
  const name = `${slugOf(title)}-${id}`;
  const home = slash(await homeDir());
  const folder = `${home}/.gear/worktrees/${slash(repo).split("/").pop()}-${name}`;
  const branch = `gear/${name}`;
  await native.createDir(`${home}/.gear/worktrees`).catch(() => {});
  const made = await git(repo, ["worktree", "add", "-b", branch, folder, base], 180);
  if (!made.ok) return fail((made.stderr || made.stdout).trim().slice(0, 300));
  await invoke("workspace_authorize", { path: folder, workspace: currentWorkspaceEnv() }).catch(() => {});
  const dirty = await git(repo, ["status", "--porcelain", "-uno"]);
  if (dirty.ok && dirty.stdout.trim()) toast.info("The agent starts from your last commit", { description: "Your uncommitted changes aren't in its copy." });
  await bringExtras(repo, folder);
  await prepare(repo, folder);
  // The open folder may be a folder inside the repository.
  const inside = slash(root).slice(slash(repo).length);
  return { root: slash(root).toLowerCase().startsWith(slash(repo).toLowerCase()) && inside ? folder + inside : folder, copy: { repo: slash(root), top: slash(repo), folder, branch, base } };
}

/** Ignored files the agent needs (.env and the like), as named in `.worktreeinclude`. */
async function bringExtras(repo: string, folder: string): Promise<void> {
  if ((await read(`${repo}/.worktreeinclude`)) === null) return;
  const r = await git(repo, ["ls-files", "--others", "--ignored", "--exclude-from=.worktreeinclude"]);
  if (!r.ok) return;
  for (const rel of r.stdout.split(/\r?\n/).filter(Boolean).slice(0, MAX_EXTRA)) {
    const dest = `${folder}/${rel}`.replace(/\/[^/]*$/, "");
    await native.createDir(dest).catch(() => {});
    await invoke("fs_copy", { sources: [`${repo}/${rel}`], destDir: dest, workspace: currentWorkspaceEnv() }).catch(() => {});
  }
}

async function prepare(repo: string, folder: string): Promise<void> {
  const commands = setupCommands(await read(`${repo}/.gear/settings.json`), await read(`${repo}/.cursor/worktrees.json`), /^[a-z]:/i.test(repo));
  if (!commands.length) return;
  if (!isTrusted("setup", repo, commands)) {
    if (!(await confirmPick("This project prepares new copies with these commands", "Run them, now and next time", commands.join("\n")))) return;
    trust("setup", repo, commands);
  }
  const t = toast.loading("Preparing the agent's copy…", { description: commands[0].slice(0, 100) });
  for (const command of commands) {
    const r = await invoke<{ exit_code: number | null; stderr: string; stdout: string }>("hook_run", { command, shell: null, cwd: folder, stdin: "", env: { ROOT_WORKTREE_PATH: repo }, timeoutMs: 600_000 }).catch((e) => ({ exit_code: 1, stderr: String(e), stdout: "" }));
    if (r.exit_code !== 0) return void toast.error("Preparing the copy failed", { id: t, description: `${command}\n${(r.stderr || r.stdout).trim().slice(-300)}` });
  }
  toast.dismiss(t);
}

export type ProjectCopy = NonNullable<SessionMeta["copy"]>;
/** A chat with its own copy: Gear's agent, or Claude Code / Codex / Gemini. */
export interface CopyHolder {
  title: string;
  copy: ProjectCopy;
}
type Copied = SessionMeta & { copy: ProjectCopy };
export const copyOf = (id: string | null): Copied | null => {
  const s = useChatStore.getState().sessions.find((x) => x.id === id);
  return s?.copy ? (s as Copied) : null;
};

export interface Changed {
  path: string;
  added: number;
  removed: number;
}

export function parseNumstat(z: string): Changed[] {
  return z
    .split("\0")
    .filter(Boolean)
    .flatMap((line) => {
      const [a, r, ...path] = line.split("\t");
      return path.length ? [{ path: path.join("\t"), added: Number(a) || 0, removed: Number(r) || 0 }] : [];
    });
}

/** What the agent changed since its copy was made or last brought over. */
export async function changesIn(s: Pick<CopyHolder, "copy">): Promise<Changed[]> {
  await git(s.copy.folder, ["add", "-A"], 60);
  const r = await git(s.copy.folder, ["diff", "--cached", "--numstat", "--no-renames", "-z", s.copy.base], 60);
  return r.ok ? parseNumstat(r.stdout) : [];
}

/** Applies the agent's changes to the project, uncommitted. */
export async function bringOver(id: string): Promise<boolean> {
  const s = copyOf(id);
  return s ? bringOverFrom(s, (base) => useChatStore.getState().patchSession(id, { copy: { ...s.copy, base } })) : false;
}

/** Applies the changes made in `s`'s copy to the project; `moved` gets the commit later changes are measured from. */
export async function bringOverFrom(s: CopyHolder, moved: (base: string) => void): Promise<boolean> {
  const { top, folder, base } = s.copy;
  const changes = await changesIn(s);
  if (!changes.length) {
    toast.info("There is nothing to bring over");
    return false;
  }
  const patch = `${folder}.patch`;
  const fail = (r: GitResult, what: string) => {
    toast.error(what, { description: (r.stderr || r.stdout).trim().slice(0, 300) });
    return false;
  };
  const made = await git(folder, ["diff", "--cached", "--binary", "--no-renames", `--output=${patch}`, base], 60);
  if (!made.ok) return fail(made, "Couldn't collect the changes");
  let applied = await git(top, ["apply", "--whitespace=nowarn", patch], 60);
  let conflicts = false;
  if (!applied.ok) {
    // Both sides changed the same place, or the files moved on: merge.
    applied = await git(top, ["apply", "--3way", "--whitespace=nowarn", patch], 60);
    conflicts = /with conflicts/i.test(applied.stderr);
  }
  await invoke("fs_delete", { path: patch, workspace: currentWorkspaceEnv() }).catch(() => {});
  if (!applied.ok && !conflicts) return fail(applied, "Your own uncommitted changes are in the way. Commit or stash them, then try again");
  // What comes next is measured from here.
  await git(folder, [...IDENTITY, "commit", "-q", "--no-verify", "-m", `Gear: ${s.title}`], 60);
  const head = await git(folder, ["rev-parse", "HEAD"]);
  if (head.ok) moved(head.stdout.trim());
  if (conflicts) toast.warning("Brought over, with conflicts to settle", { description: "Look for the conflicted files in Source Control." });
  else toast.success(`${changes.length} file${changes.length === 1 ? "" : "s"} brought into your project`, { description: "Uncommitted, for you to look at." });
  return true;
}

export async function reviewCopy(id: string): Promise<void> {
  const s = copyOf(id);
  if (s) await reviewCopyOf(s, () => bringOver(id));
}

/** The changes in `s`'s copy, to look at file by file, bring over (`bring`) or commit on its branch. */
export async function reviewCopyOf(s: CopyHolder, bring: () => Promise<boolean>): Promise<void> {
  const changes = await changesIn(s);
  if (!changes.length) return void toast.info("This agent hasn't changed any files");
  const pick = await quickPick(
    [
      { label: "Bring everything into my project", description: "uncommitted", value: "all" },
      { label: `Keep it as a branch: ${s.copy.branch}`, description: "commits it there", value: "branch" },
      ...changes.map((c) => ({ label: c.path, description: `+${c.added} −${c.removed}`, value: `f:${c.path}`, group: "Changed files" })),
    ],
    { title: s.title, placeholder: "Pick a file to see what changed" },
  );
  if (pick === "all") return void (await bring());
  if (pick === "branch") {
    const r = await git(s.copy.folder, [...IDENTITY, "commit", "-q", "--no-verify", "-m", s.title], 60);
    if (r.ok) toast.success(`Committed on ${s.copy.branch}`);
    else toast.error("Couldn't commit", { description: (r.stderr || r.stdout).trim().slice(0, 300) });
    return;
  }
  if (!pick?.startsWith("f:")) return;
  const path = pick.slice(2);
  const [before, after] = await Promise.all([git(s.copy.folder, ["show", `${s.copy.base}:${path}`]), read(`${s.copy.folder}/${path}`)]);
  openCompare({ title: path, originalLabel: "Before", modifiedLabel: s.title, original: before.ok ? before.stdout : "", modified: after ?? "", languageHint: path });
}

/** Removes the copy and its branch, asking first when that loses work and the user hasn't `agreed` already. */
export async function removeCopy(id: string, agreed = false): Promise<boolean> {
  const s = copyOf(id);
  if (!s) return true;
  if (!agreed && isBusyRun(id) && !(await confirmPick(`"${s.title}" is still working`, "Stop it and delete its copy"))) return false;
  const stop = async () => useChatStore.getState().stopSession(id);
  if (!agreed) return discardCopy(s, stop);
  await stop();
  return deleteCopy(s.copy);
}

/** Asks before losing changes that weren't brought over, then deletes the copy (`release` first lets go of it). */
export async function discardCopy(s: CopyHolder, release: () => Promise<void>): Promise<boolean> {
  const changes = await changesIn(s).catch(() => []);
  if (changes.length && !(await confirmPick(`Delete the copy of "${s.title}"?`, "Delete", `Its changes to ${changes.length} file${changes.length === 1 ? "" : "s"} weren't brought over and are lost.`))) return false;
  await release();
  return deleteCopy(s.copy);
}

/** The folder and its branch, gone. */
export async function deleteCopy(copy: ProjectCopy): Promise<boolean> {
  const { top, folder, branch } = copy;
  const r = await git(top, ["worktree", "remove", "--force", folder], 120);
  // Windows keeps a folder that a program still has open.
  if (!r.ok) {
    await git(top, ["worktree", "prune"]);
    if (await native.readDirAll(folder).then(() => true, () => false)) {
      toast.error("Couldn't delete the agent's copy", { description: `${folder}\n${r.stderr.trim().slice(0, 200)}` });
      return false;
    }
  }
  await git(top, ["branch", "-D", branch]);
  return true;
}
