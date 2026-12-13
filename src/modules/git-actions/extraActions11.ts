// Git workflows, part eleven: squash-merge a branch, fetch a shallow clone's
// full history, take a wrongly committed file back out of the last commit.

import { toast } from "sonner";
import { native } from "@/modules/ai/lib/native";
import { confirmPick, inputBox, quickPick } from "@/modules/quick-pick";
import { BRANCH_FORMAT, parseBranches } from "./branches";
import { ignoreLineFor, looksAccidental, squashMessage } from "./extras11";
import { git, gitOrToast, requireRepo } from "./gitCli";

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** All of a branch's changes as one commit on the current branch. */
export async function squashMerge(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const here = (await git(root, ["branch", "--show-current"])).stdout.trim();
  if (!here) return void toast.error("Not on a branch");
  if ((await git(root, ["status", "--porcelain", "--untracked-files=no"])).stdout.trim()) return void toast.error("Commit or stash your changes first", { description: "A squash merge stages the branch's changes and needs a clean start." });
  const list = await gitOrToast(root, ["for-each-ref", `--format=${BRANCH_FORMAT}`, "refs/heads"], "List branches");
  if (list === null) return;
  const branch = await quickPick(
    parseBranches(list).filter((b) => b.name !== here).map((b) => ({ label: b.name, description: b.subject, value: b.name })),
    { title: `Squash which branch into ${here}?`, emptyText: "No other branches" },
  );
  if (!branch) return;
  const subjects = (await git(root, ["log", "--reverse", "--no-merges", "--format=%s", `${here}..${branch}`])).stdout.trim().split(/\r?\n/).filter(Boolean);
  if (subjects.length === 0) return void toast.info(`${here} already has everything from ${branch}`);
  const r = await git(root, ["merge", "--squash", branch], 120);
  if (!r.ok) {
    const conflicts = (await git(root, ["diff", "--name-only", "--diff-filter=U"])).stdout.trim();
    return void toast.error(conflicts ? "The squash has conflicts" : "Squash merge failed", { description: conflicts ? `${conflicts.split(/\r?\n/).slice(0, 5).join(", ")} — resolve, then commit (or git reset --merge to cancel).` : r.stderr.trim().slice(0, 300) });
  }
  const message = await inputBox({ title: `Commit ${plural(subjects.length, "commit")} from ${branch} as one`, value: squashMessage(branch, subjects).split("\n")[0], prompt: "The commit lists each squashed commit below this line." });
  if (message === undefined) {
    await git(root, ["reset", "--merge"]);
    return void toast.info("Cancelled; nothing was merged");
  }
  const full = squashMessage(branch, subjects).replace(/^[^\n]*/, message.trim() || `Merge ${branch}`);
  if ((await gitOrToast(root, ["commit", "-m", full], "Commit")) === null) return;
  toast.success(`Squashed ${branch} into ${here}`, { description: `One commit for ${plural(subjects.length, "commit")}. ${branch} itself is unchanged; delete it when you're done.` });
}

/** A shallow clone (CI, --depth) cuts history short for log and blame; fetch the rest. */
export async function unshallow(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const shallow = (await git(root, ["rev-parse", "--is-shallow-repository"])).stdout.trim() === "true";
  if (!shallow) return void toast.info("This repository already has its full history");
  const loading = toast.loading("Fetching the full history…");
  const r = await git(root, ["fetch", "--unshallow", "--tags"], 300);
  if (!r.ok) return void toast.error("Couldn't fetch the full history", { id: loading, description: r.stderr.trim().slice(0, 300) });
  const count = (await git(root, ["rev-list", "--count", "HEAD"])).stdout.trim();
  toast.success("Full history fetched", { id: loading, description: `${count} commits on this branch. History, blame and bisect now go all the way back.` });
}

/** A file that shouldn't have been committed: out of the last commit (kept on disk) and ignored from now on. */
export async function uncommitFile(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const files = (await git(root, ["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", "HEAD"])).stdout.replace(/\r/g, "").split("\n").filter(Boolean);
  if (files.length === 0) return void toast.info("The last commit has no files");
  const items = files
    .map((f) => ({ f, why: looksAccidental(f) }))
    .sort((a, b) => Number(!!b.why) - Number(!!a.why))
    .map(({ f, why }) => ({ label: f, description: why ?? "", value: f }));
  const file = await quickPick(items, { title: "Take which file out of the last commit? (it stays on disk)" });
  if (!file) return;
  const pushed = (await git(root, ["branch", "-r", "--contains", "HEAD"])).stdout.trim();
  const secret = /secrets|private key/.test(looksAccidental(file) ?? "");
  if (pushed && !(await confirmPick("That commit is already pushed", "Rewrite it anyway (needs a force push)", secret ? "The file is already on the remote: treat any secret in it as leaked and rotate it." : "Others may already have it."))) return;
  if ((await gitOrToast(root, ["rm", "--cached", "--quiet", "--", file], "Untrack")) === null) return;
  const ignorePath = `${root.replace(/[\\/]+$/, "")}/.gitignore`;
  const current = await native.readFile(ignorePath).catch(() => null);
  const text = current && current.kind === "text" ? current.content : "";
  const line = ignoreLineFor(file);
  if (!text.split(/\r?\n/).some((l) => l.trim() === line)) {
    await native.writeFile(ignorePath, `${text.replace(/\s*$/, "")}${text.trim() ? "\n" : ""}${line}\n`, "user");
    await git(root, ["add", ".gitignore"]);
  }
  if ((await gitOrToast(root, ["commit", "--amend", "--no-edit", "--no-verify"], "Amend")) === null) return;
  toast.success(`${file} is out of the last commit`, { description: `Still on disk, now in .gitignore.${secret && pushed ? " It was pushed: rotate the secret." : ""}` });
}

export const GIT_EXTRA_ACTIONS_11 = [
  { id: "git.squashMerge", label: "Git: Squash-merge a branch into this one…", keywords: ["squash", "merge --squash", "one commit", "combine branch"], run: () => void squashMerge() },
  { id: "git.unshallow", label: "Git: Fetch full history (shallow clone)", keywords: ["shallow", "unshallow", "depth", "history missing", "grafted", "blame"], run: () => void unshallow() },
  { id: "git.uncommitFile", label: "Git: Take a file out of the last commit (keep it on disk)…", keywords: [".env", "secret", "committed by mistake", "rm --cached", "remove from commit", "untrack", "node_modules"], run: () => void uncommitFile() },
];
