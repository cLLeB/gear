// Commit exactly the files the agent changed in this chat, with a message
// drafted from their diff: other work in the repository (staged or not) is
// left alone.

import { toast } from "sonner";
import { generateOneShot, oneShotUnavailableReason } from "@/modules/ai/lib/oneShot";
import { currentRepoRoot, git } from "@/modules/git-actions/gitCli";
import { inputBox } from "@/modules/quick-pick/store";
import { COMMIT_MESSAGE_SYSTEM_PROMPT, cleanCommitMessage, isValidCommitMessage } from "@/modules/source-control/useSourceControlPanel";
import type { FileChange } from "./changes";

const norm = (p: string) => p.replace(/\\/g, "/");

/** Paths inside `root`, relative to it; files outside the repository are left out. */
export function relativeToRepo(root: string, paths: string[]): string[] {
  const r = norm(root).replace(/\/+$/, "").toLowerCase();
  const out: string[] = [];
  for (const p of paths) {
    const n = norm(p);
    if (n.toLowerCase().startsWith(`${r}/`)) out.push(n.slice(r.length + 1));
  }
  return out;
}

export function commitPrompt(files: string[], diff: string): string {
  return [
    "Write one commit message for these changes.",
    "Format: type(scope): subject. Allowed types: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert.",
    "Use a short lowercase subject in imperative mood. Omit the scope if it would be vague.",
    "",
    "Files:",
    ...files.map((f) => `- ${f}`),
    "",
    "Diff:",
    diff || "(no textual diff)",
  ].join("\n");
}

/** Returns true when a commit was made. */
export async function commitAgentChanges(changes: FileChange[]): Promise<boolean> {
  const root = await currentRepoRoot();
  if (!root) return void toast.error("This folder isn't a git repository"), false;
  const files = relativeToRepo(root, changes.map((c) => c.path));
  if (!files.length) return void toast.error("None of the changed files are in this repository"), false;
  const created = relativeToRepo(root, changes.filter((c) => c.original === null).map((c) => c.path));
  // New files have to be known to git for the diff (and the commit) to include them.
  if (created.length) await git(root, ["add", "--intent-to-add", "--", ...created]);
  const diff = (await git(root, ["diff", "--no-color", "HEAD", "--", ...files], 30)).stdout;

  let draft = "";
  if (!oneShotUnavailableReason()) {
    const t = toast.loading("Writing a commit message…");
    try {
      const reply = cleanCommitMessage(await generateOneShot({ system: COMMIT_MESSAGE_SYSTEM_PROMPT, prompt: commitPrompt(files, diff.slice(0, 40000)), maxOutputTokens: 120, temperature: 0.2 }));
      if (isValidCommitMessage(reply)) draft = reply;
    } catch {
      /* the user writes it */
    } finally {
      toast.dismiss(t);
    }
  }
  const message = await inputBox({
    title: `Commit the agent's changes (${files.length} ${files.length === 1 ? "file" : "files"})`,
    value: draft,
    placeholder: "type(scope): what changed",
    prompt: files.length <= 4 ? files.join(", ") : `${files.slice(0, 3).join(", ")} and ${files.length - 3} more`,
    validate: (v) => (v.trim() ? null : "Write a commit message"),
  });
  if (!message?.trim()) return false;
  await git(root, ["add", "--", ...files]);
  // With paths, git commits just those files, whatever else is staged.
  const r = await git(root, ["commit", "-m", message.trim(), "--", ...files], 60);
  if (!r.ok) {
    toast.error("Commit failed", { description: (r.stderr || r.stdout).trim().slice(0, 400) });
    return false;
  }
  const hash = (await git(root, ["rev-parse", "--short", "HEAD"])).stdout.trim();
  toast.success(`Committed ${hash}`, { description: message.trim() });
  return true;
}
