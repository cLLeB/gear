// Git workflows, part nine: clone and open a repository, see or undo what the
// last pull/merge brought in, compare any two refs file by file.

import { homeDir } from "@tauri-apps/api/path";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { IS_WINDOWS } from "@/lib/platform";
import { shellWord } from "@/lib/shellQuote";
import { openCompare } from "@/modules/compare/CompareDialog";
import { confirmPick, inputBox, quickPick } from "@/modules/quick-pick";
import { cloneDirName, cloneUrl, lastIntegration, type NameStatus, parseNameStatus } from "./extras9";
import { git, gitOrToast, requireRepo } from "./gitCli";

const STATUS: Record<string, string> = { A: "added", M: "modified", D: "deleted", R: "renamed", C: "copied", T: "type changed" };
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Clone a repository into a folder and open it in a terminal (the explorer follows). */
export async function cloneRepository(): Promise<void> {
  const typed = await inputBox({ title: "Clone which repository?", placeholder: "https://github.com/owner/repo  ·  owner/repo  ·  git@host:owner/repo.git", validate: (v) => (cloneUrl(v) ? null : "A git URL, or owner/repo for GitHub") });
  const url = typed ? cloneUrl(typed) : null;
  if (!url) return;
  const root = app().workspaceRoot();
  const defaultParent = root ? root.replace(/[\\/][^\\/]*[\\/]?$/, "") : (await homeDir()).replace(/[\\/]+$/, "");
  const parent = await inputBox({ title: "Clone into which folder?", value: defaultParent, prompt: `Creates ${cloneDirName(url)}/ there.` });
  if (!parent?.trim()) return;
  const dir = cloneDirName(url);
  const clone = `git clone ${shellWord(url)} ${shellWord(dir)}`;
  // Gear's Windows terminals run PowerShell, where 5.1 has no &&.
  const command = IS_WINDOWS ? `${clone}; if ($?) { cd ${shellWord(dir)} }` : `${clone} && cd ${shellWord(dir)}`;
  app().openTerminal({ cwd: parent.trim(), command });
  toast.info(`Cloning ${dir}…`, { description: "The explorer opens it when the clone finishes." });
}

async function integration(root: string) {
  const reflog = await gitOrToast(root, ["reflog", "--format=%H%x09%gs", "-n", "200"], "Read reflog");
  if (reflog === null) return null;
  const found = lastIntegration(reflog);
  if (!found) toast.info("No pull, merge or rebase in recent history");
  return found;
}

function compareFile(root: string, a: string, b: string, f: NameStatus, title: string): Promise<void> {
  return (async () => {
    const before = f.status === "A" ? "" : (await git(root, ["show", `${a}:${f.oldPath ?? f.path}`])).stdout;
    const after = f.status === "D" ? "" : (await git(root, ["show", `${b}:${f.path}`])).stdout;
    openCompare({ title, originalLabel: a.slice(0, 12), modifiedLabel: b.slice(0, 12), original: before, modified: after, languageHint: f.path });
  })();
}

async function browseChanges(root: string, a: string, b: string, heading: string): Promise<void> {
  const files = parseNameStatus((await git(root, ["diff", "--name-status", "-M", a, b], 60)).stdout);
  const commits = (await git(root, ["log", "--oneline", "--no-merges", `${a}..${b}`])).stdout.trim().split(/\r?\n/).filter(Boolean);
  if (files.length === 0) return void toast.info("No file changes");
  for (;;) {
    const pick = await quickPick(
      files.map((f) => ({ label: f.path, description: f.oldPath ? `renamed from ${f.oldPath}` : (STATUS[f.status] ?? f.status), value: f })),
      { title: `${heading} — ${plural(commits.length, "commit")}, ${plural(files.length, "file")}` },
    );
    if (!pick) return;
    await compareFile(root, a, b, pick, `${pick.path}: ${a.slice(0, 7)} → ${b.slice(0, 7)}`);
    return;
  }
}

/** The commits and files the last pull / merge / rebase brought in. */
export async function lastPullChanges(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const found = await integration(root);
  if (!found) return;
  await browseChanges(root, found.before, found.after, `What the last ${found.action} brought in`);
}

/** Put HEAD back where it was before the last pull / merge / rebase, keeping uncommitted work. */
export async function undoLastPull(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const found = await integration(root);
  if (!found) return;
  const head = (await git(root, ["rev-parse", "HEAD"])).stdout.trim();
  const since = head === found.after ? 0 : Number((await git(root, ["rev-list", "--count", `${found.after}..HEAD`])).stdout.trim() || "0");
  const pushed = (await git(root, ["branch", "-r", "--contains", found.after])).stdout.trim();
  const ok = await confirmPick(
    `Undo the last ${found.action}?`,
    `Reset to ${found.before.slice(0, 7)} (before it)`,
    [since ? `⚠ ${plural(since, "commit")} made after it will be undone too.` : "", pushed ? "⚠ The result is already on a remote; undoing it locally will need a force push to match." : "", "Uncommitted changes are kept; Git: Recover from reflog can redo it."].filter(Boolean).join(" "),
  );
  if (!ok) return;
  if ((await gitOrToast(root, ["reset", "--keep", found.before], "Undo")) === null) return;
  toast.success(`Undid the last ${found.action}`, { description: `HEAD is back at ${found.before.slice(0, 7)}.` });
}

/** Any two branches, tags or commits: the files that differ, each opened as a diff. */
export async function compareRefs(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const refs = (await git(root, ["for-each-ref", "--sort=-creatordate", "--format=%(refname:short)\t%(objecttype)", "refs/tags", "refs/heads", "refs/remotes"])).stdout
    .replace(/\r/g, "")
    .split("\n")
    .filter((l) => l && !l.startsWith("origin/HEAD"))
    .map((l) => l.split("\t")[0]);
  const items = refs.map((r) => ({ label: r, value: r }));
  const a = await quickPick(items, { title: "Compare from (older)…", allowCustom: true, placeholder: "branch, tag or commit" });
  if (!a) return;
  const b = await quickPick([{ label: "HEAD", description: "what you have checked out", value: "HEAD" }, ...items.filter((i) => i.value !== a)], { title: `Compare ${a} with…`, allowCustom: true });
  if (!b) return;
  for (const r of [a, b]) {
    if (!(await git(root, ["rev-parse", "--verify", "--quiet", `${r}^{commit}`])).ok) return void toast.error(`${r} isn't a branch, tag or commit here`);
  }
  await browseChanges(root, a, b, `${a} → ${b}`);
}

export const GIT_EXTRA_ACTIONS_9 = [
  { id: "git.clone", label: "Git: Clone a repository…", keywords: ["clone", "download", "github", "checkout", "get repo", "owner/repo"], run: () => void cloneRepository() },
  { id: "git.lastPull", label: "Git: What did my last pull / merge bring in?", keywords: ["pull", "merge", "changes", "new commits", "orig_head", "what changed", "fetch"], run: () => void lastPullChanges() },
  { id: "git.undoPull", label: "Git: Undo the last pull / merge…", keywords: ["undo", "pull", "merge", "revert", "orig_head", "reset", "bad merge"], run: () => void undoLastPull() },
  { id: "git.compareRefs", label: "Git: Compare two branches, tags or commits…", keywords: ["diff", "compare", "release", "tag", "between", "what changed"], run: () => void compareRefs() },
];
