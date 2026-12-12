// Git workflows, part five: preview a merge's conflicts before doing it,
// amend staged changes into the last commit, stash only some files, and a
// changelog since the last tag.

import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { parseGitStatus } from "@/lib/toolkit/parseGitStatus";
import { openTextViewer } from "@/modules/compare/CompareDialog";
import { confirmPick, inputBox, quickPick } from "@/modules/quick-pick";
import { writeTerminalClipboard } from "@/modules/terminal/lib/terminalClipboard";
import { baseFromRemoteHead, BRANCH_FORMAT, parseBranches } from "./branches";
import { buildChangelog, parseLogRecords, parseMergeTree } from "./extras5";
import { git, gitOrToast, requireRepo } from "./gitCli";

const unquote = (p: string) => (p.startsWith('"') && p.endsWith('"') ? p.slice(1, -1).replace(/\\(.)/g, "$1") : p);

async function currentBranch(root: string): Promise<string | null> {
  const r = await git(root, ["branch", "--show-current"]);
  return r.ok && r.stdout.trim() ? r.stdout.trim() : null;
}

/** Would merging another branch into this one conflict? Answered without touching the work tree. */
export async function previewMerge(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const fetching = toast.loading("Fetching so the preview is up to date…");
  await git(root, ["fetch", "--quiet"], 60);
  toast.dismiss(fetching);
  const head = await git(root, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
  const remoteDefault = head.ok ? baseFromRemoteHead(head.stdout) : null;
  const here = await currentBranch(root);
  const list = await gitOrToast(root, ["for-each-ref", `--format=${BRANCH_FORMAT}`, "refs/heads"], "List branches");
  if (list === null) return;
  const branches = parseBranches(list).filter((b) => b.name !== here);
  const items = [
    ...(remoteDefault ? [{ label: `origin/${remoteDefault}`, description: "the remote's default branch, just fetched", value: `origin/${remoteDefault}` }] : []),
    ...branches.map((b) => ({ label: b.name, description: b.subject, value: b.name })),
  ];
  const target = await quickPick(items, { title: `Preview merging which branch into ${here ?? "HEAD"}?`, emptyText: "No other branches", allowCustom: true });
  if (!target) return;

  const r = await git(root, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "HEAD", target], 60);
  const exit = r.ok ? 0 : /^[0-9a-f]{40}/.test(r.stdout) ? 1 : 2;
  const preview = parseMergeTree(r.stdout, exit);
  if (!preview) {
    toast.error("Couldn't preview the merge", { description: (r.stderr || r.stdout).trim().slice(0, 300) || "Merge previews need git 2.38 or newer." });
    return;
  }
  if (preview.clean) {
    toast.success(`${target} merges into ${here ?? "HEAD"} cleanly`, { description: "No conflicts. Nothing was changed." });
    return;
  }
  const file = await quickPick(
    preview.conflicts.map((f) => ({ label: f, description: "would conflict", value: f })),
    { title: `${preview.conflicts.length} file${preview.conflicts.length === 1 ? "" : "s"} would conflict merging ${target} — nothing was changed` },
  );
  if (file) app().openFile(`${root.replace(/[\\/]+$/, "")}/${file}`);
}

/** `git commit --amend --no-edit`, with a warning when the commit was already pushed. */
export async function amendStaged(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const staged = await git(root, ["diff", "--cached", "--quiet"]);
  if (staged.ok) return void toast.info("Nothing is staged", { description: "Stage the changes to add to the last commit first." });
  const pushed = await git(root, ["branch", "-r", "--contains", "HEAD"]);
  if (pushed.ok && pushed.stdout.trim()) {
    const where = pushed.stdout.trim().split(/\r?\n/)[0].trim();
    const ok = await confirmPick(
      "The last commit is already pushed",
      "Amend anyway (needs a force push)",
      `It is on ${where}. Amending rewrites it, so pushing will need --force-with-lease.`,
    );
    if (!ok) return;
  }
  const out = await gitOrToast(root, ["commit", "--amend", "--no-edit"], "Amend");
  if (out === null) return;
  const sha = (await git(root, ["rev-parse", "--short", "HEAD"])).stdout.trim();
  toast.success(`Added the staged changes to the last commit (${sha})`);
}

/** Stash only the files ticked in a picker, leaving the rest of the work in place. */
export async function stashSomeFiles(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const status = await gitOrToast(root, ["status", "--porcelain=v1", "--untracked-files=all"], "Status");
  if (status === null) return;
  const files = parseGitStatus(status.replace(/\r/g, "")).map((e) => ({ path: unquote(e.path), untracked: e.untracked, code: `${e.index}${e.working}`.trim() }));
  if (files.length === 0) return void toast.info("No changes to stash");
  const chosen = new Set<string>();
  for (;;) {
    const pick = await quickPick<string>(
      [
        { label: chosen.size ? `Stash ${chosen.size} selected file${chosen.size === 1 ? "" : "s"}` : "Pick the files to stash", description: chosen.size ? "the other changes stay" : "", value: "__done" },
        ...files.map((f) => ({ label: `${chosen.has(f.path) ? "☑" : "☐"} ${f.path}`, description: f.untracked ? "untracked" : f.code, value: f.path })),
      ],
      { title: "Stash only some files — pick to tick" },
    );
    if (pick === undefined) return;
    if (pick === "__done") {
      if (chosen.size === 0) continue;
      break;
    }
    if (chosen.has(pick)) chosen.delete(pick);
    else chosen.add(pick);
  }
  const message = await inputBox({ title: "Stash message (optional)", placeholder: "wip: half-done refactor" });
  if (message === undefined) return;
  const anyUntracked = files.some((f) => f.untracked && chosen.has(f.path));
  const args = ["stash", "push", ...(anyUntracked ? ["--include-untracked"] : []), ...(message.trim() ? ["-m", message.trim()] : []), "--", ...chosen];
  const out = await gitOrToast(root, args, "Stash");
  if (out !== null) toast.success(`Stashed ${chosen.size} file${chosen.size === 1 ? "" : "s"}`, { description: "Get them back from Git: Stashes." });
}

/** A Markdown changelog of the commits since the last tag. */
export async function changelogSinceTag(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const tag = await git(root, ["describe", "--tags", "--abbrev=0"]);
  const since = tag.ok ? tag.stdout.trim() : null;
  const range = since ? [`${since}..HEAD`] : ["-n", "200"];
  const log = await gitOrToast(root, ["log", "--no-merges", "--format=%h%x1f%s%x1f%b%x1e", ...range], "Read history");
  if (log === null) return;
  const entries = parseLogRecords(log);
  if (since && entries.length === 0) return void toast.info(`No commits since ${since}`);
  const md = buildChangelog(entries, since ? `Changes since ${since}` : "Changes");
  await writeTerminalClipboard(md);
  toast.success("Changelog copied", { description: `${entries.length} commit${entries.length === 1 ? "" : "s"}${since ? ` since ${since}` : ""}` });
  openTextViewer(since ? `Changelog since ${since}` : "Changelog", md, "CHANGELOG.md");
}

export const GIT_EXTRA_ACTIONS_5 = [
  { id: "git.previewMerge", label: "Git: Preview a merge (which files would conflict)…", keywords: ["merge-tree", "conflict", "dry run", "will it merge", "rebase", "check"], run: () => void previewMerge() },
  { id: "git.amendStaged", label: "Git: Add staged changes to the last commit (keep message)", keywords: ["amend", "no-edit", "fixup", "forgot"], run: () => void amendStaged() },
  { id: "git.stashSome", label: "Git: Stash only some files…", keywords: ["stash", "partial", "pathspec", "shelve", "park"], run: () => void stashSomeFiles() },
  { id: "git.changelog", label: "Git: Changelog since the last tag", keywords: ["release notes", "changes", "tag", "conventional", "markdown"], run: () => void changelogSinceTag() },
];
