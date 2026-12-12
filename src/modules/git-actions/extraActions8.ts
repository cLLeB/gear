// Git workflows, part eight: publish a folder to GitHub, fix line endings,
// fix the author of unpushed commits, leave detached HEAD safely, and find
// unpushed work on every branch.

import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { native } from "@/modules/ai/lib/native";
import { confirmPick, inputBox, quickPick } from "@/modules/quick-pick";
import { generateGitignore } from "@/modules/workspace/workspaceTools";
import { eolProblems, parseEol, parseUnpushed, repoNameFor } from "./extras8";
import { git, gitOrToast, requireRepo } from "./gitCli";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** git init (if needed), a first commit, then a GitHub repository via gh and a push. */
export async function publishToGitHub(): Promise<void> {
  const root = app().workspaceRoot();
  if (!root) return void toast.error("Open a folder first");
  const repo = await native.gitResolveRepo(root).catch(() => null);
  if (repo) {
    const origin = await git(repo.repoRoot, ["remote", "get-url", "origin"]);
    if (origin.ok) return void toast.info("This repository already has a remote", { description: origin.stdout.trim() });
  }
  const gh = await invoke<string | null>("lsp_detect", { command: "gh" }).catch(() => null);
  const where = repo?.repoRoot ?? root;
  if (!repo) {
    if (!(await confirmPick(`Start a git repository in ${repoNameFor(root)}?`, "git init", "Creates .git here with a main branch."))) return;
    if ((await gitOrToast(where, ["init", "-b", "main"], "git init")) === null) return;
  }
  const ignore = await native.readFile(`${where.replace(/[\\/]+$/, "")}/.gitignore`).catch(() => null);
  if (!ignore || ignore.kind !== "text") {
    const add = await confirmPick("There is no .gitignore", "Pick what to ignore first", "So build output, dependencies and secrets stay out of the first commit.");
    if (add) await generateGitignore();
  }
  const name = (await git(where, ["config", "user.name"])).stdout.trim();
  const email = (await git(where, ["config", "user.email"])).stdout.trim();
  if (!name || !email) return void toast.error("Git doesn't know who you are yet", { description: "Run Git: Commit identity for this repository… and try again." });
  const hasCommit = (await git(where, ["rev-parse", "--verify", "--quiet", "HEAD"])).ok;
  if (!hasCommit) {
    if ((await gitOrToast(where, ["add", "-A"], "Stage")) === null) return;
    const staged = (await git(where, ["diff", "--cached", "--name-only"])).stdout.trim();
    if (!staged) return void toast.error("Nothing to commit", { description: "The folder is empty or everything is ignored." });
    if ((await gitOrToast(where, ["commit", "-m", "Initial commit"], "First commit")) === null) return;
  }
  if (!gh) {
    toast.success("Committed", { description: "Install the GitHub CLI (gh) to create the GitHub repository from here, or add a remote with Git: Remotes…" });
    return;
  }
  const auth = await native.runCommand("gh auth status", where, 20);
  if (auth.exit_code !== 0) return void toast.error("gh isn't signed in", { description: "Run gh auth login in a terminal, then try again." });
  const repoName = await inputBox({ title: "Name of the GitHub repository", value: repoNameFor(where), validate: (v) => (/^[A-Za-z0-9._-]+$/.test(v.trim()) ? null : "Letters, digits, . _ and - only") });
  if (!repoName?.trim()) return;
  const visibility = await quickPick(
    [
      { label: "Private", description: "only you and people you invite", value: "--private" },
      { label: "Public", description: "anyone can see it", value: "--public" },
    ],
    { title: `Who can see ${repoName.trim()}?` },
  );
  if (!visibility) return;
  const creating = toast.loading("Creating the repository and pushing…");
  const r = await native.runCommand(`gh repo create ${repoName.trim()} ${visibility} --source . --remote origin --push`, where, 180);
  if (r.exit_code !== 0) return void toast.error("gh couldn't create the repository", { id: creating, description: (r.stderr || r.stdout).trim().slice(0, 300) });
  const url = (r.stdout.match(/https:\/\/github\.com\/\S+/) ?? [])[0];
  toast.success(`Published ${repoName.trim()}`, { id: creating, description: url ?? "Pushed to GitHub." });
}

/** Files stored with CRLF / mixed endings: add `* text=auto` and renormalize them. */
export async function fixLineEndings(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const problems = eolProblems(parseEol((await git(root, ["ls-files", "--eol"], 60)).stdout));
  if (problems.length === 0) return void toast.success("Line endings are consistent", { description: "Every text file is stored with LF." });
  const staged = (await git(root, ["diff", "--cached", "--name-only"])).stdout.trim();
  if (staged) return void toast.error("Commit or unstage your staged changes first", { description: "The fix stages files, and it should be a commit of its own." });
  const pick = await quickPick(
    [
      { label: `Store ${plural(problems.length, "file")} with LF`, description: "adds * text=auto to .gitattributes and stages the renormalized files", value: "fix" as const },
      ...problems.slice(0, 200).map((p) => ({ label: p.path, description: `stored as ${p.index.toUpperCase()}`, value: "list" as const })),
    ],
    { title: `${plural(problems.length, "file")} stored with Windows (CRLF) or mixed line endings` },
  );
  if (pick !== "fix") return;
  const attrsPath = `${root.replace(/[\\/]+$/, "")}/.gitattributes`;
  const attrs = await native.readFile(attrsPath).catch(() => null);
  const current = attrs && attrs.kind === "text" ? attrs.content : "";
  if (!/^\*\s+text=auto\b/m.test(current)) {
    const next = `${current.replace(/\s*$/, "")}${current.trim() ? "\n" : ""}# Store text files with LF; check them out with the platform's endings.\n* text=auto\n`;
    await native.writeFile(attrsPath, next, "user");
  }
  if ((await gitOrToast(root, ["add", "--renormalize", "."], "Renormalize")) === null) return;
  await git(root, ["add", ".gitattributes"]);
  const changed = (await git(root, ["diff", "--cached", "--name-only"])).stdout.trim().split(/\r?\n/).filter(Boolean).length;
  toast.success(`Staged ${plural(changed, "file")} with normalized line endings`, { description: "Review and commit them as one change, e.g. \"chore: normalize line endings\"." });
}

/** Rewrite the unpushed commits so they carry the current user.name / user.email. */
export async function fixUnpushedAuthor(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const up = await git(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  if (!up.ok) return void toast.error("This branch has no upstream", { description: "Only commits that aren't pushed yet can be rewritten safely, so the branch needs one." });
  const base = up.stdout.trim();
  const authors = (await git(root, ["log", "--format=%an <%ae>", `${base}..HEAD`])).stdout.trim().split(/\r?\n/).filter(Boolean);
  if (authors.length === 0) return void toast.info(`No unpushed commits on top of ${base}`);
  const me = `${(await git(root, ["config", "user.name"])).stdout.trim()} <${(await git(root, ["config", "user.email"])).stdout.trim()}>`;
  const wrong = authors.filter((a) => a !== me);
  if (wrong.length === 0) return void toast.success(`All ${plural(authors.length, "unpushed commit")} are already by ${me}`);
  const ok = await confirmPick(
    `Rewrite ${plural(authors.length, "unpushed commit")} as ${me}?`,
    "Rewrite the author",
    `Now by: ${[...new Set(wrong)].join(", ")}. Set the right identity first with Git: Commit identity… if this isn't it.`,
  );
  if (!ok) return;
  const status = (await git(root, ["status", "--porcelain", "--untracked-files=no"])).stdout.trim();
  const r = await git(root, ["rebase", "--autostash", "-r", base, "--exec", "git commit --amend --no-edit --no-verify --reset-author"], 180);
  if (!r.ok) {
    await git(root, ["rebase", "--abort"]);
    return void toast.error("Couldn't rewrite the commits; nothing was changed", { description: (r.stderr || r.stdout).trim().slice(0, 300) });
  }
  toast.success(`${plural(authors.length, "commit")} now by ${me}`, { description: status ? "Your uncommitted changes were kept." : undefined });
}

/** On a detached HEAD: keep what was done here on a new branch, or go back to the last branch. */
export async function leaveDetachedHead(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  if ((await git(root, ["symbolic-ref", "-q", "HEAD"])).ok) return void toast.info("You're on a branch, not a detached HEAD");
  const head = (await git(root, ["rev-parse", "--short", "HEAD"])).stdout.trim();
  const prev = await git(root, ["rev-parse", "--abbrev-ref", "@{-1}"]);
  const previous = prev.ok && prev.stdout.trim() && prev.stdout.trim() !== "HEAD" ? prev.stdout.trim() : null;
  const orphans = (await git(root, ["rev-list", "--count", "HEAD", "--not", "--branches", "--remotes", "--tags"])).stdout.trim();
  const lost = Number(orphans || "0");
  const pick = await quickPick(
    [
      { label: "Make a branch here", description: lost ? `keeps the ${plural(lost, "commit")} made since detaching` : "starts a branch at this commit", value: "branch" },
      ...(previous ? [{ label: `Go back to ${previous}`, description: lost ? `⚠ leaves ${plural(lost, "commit")} on no branch` : "nothing is lost", value: "back" }] : []),
    ],
    { title: `HEAD is detached at ${head}` },
  );
  if (pick === "branch") {
    const name = await inputBox({ title: "Name the new branch", placeholder: "fix/try-something" });
    if (!name?.trim()) return;
    if ((await gitOrToast(root, ["switch", "-c", name.trim()], "Create branch")) !== null) toast.success(`On ${name.trim()} now`, { description: lost ? `With the ${plural(lost, "commit")} made while detached.` : undefined });
  } else if (pick === "back" && previous) {
    if (lost && !(await confirmPick(`Leave ${plural(lost, "commit")} behind?`, `Go back to ${previous} anyway`, "They stay reachable for a while from Git: Recover from reflog."))) return;
    if ((await gitOrToast(root, ["switch", previous], "Switch")) !== null) toast.success(`Back on ${previous}`);
  }
}

/** Every branch with commits the remote doesn't have — pick one to push it. */
export async function unpushedWork(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  await git(root, ["fetch", "--quiet", "--prune"], 60);
  const list = parseUnpushed((await git(root, ["for-each-ref", "--format=%(refname:short)%09%(upstream:short)%09%(upstream:track,nobracket)", "refs/heads"])).stdout);
  if (list.length === 0) return void toast.success("Every branch is pushed");
  const pick = await quickPick(
    list.map((b) => ({
      label: b.name,
      description: b.gone ? `its remote branch ${b.upstream} was deleted` : b.upstream ? `${plural(b.ahead ?? 0, "commit")} not on ${b.upstream}` : "never pushed",
      value: b,
    })),
    { title: `${plural(list.length, "branch")} with work only on this machine — pick one to push` },
  );
  if (!pick) return;
  const args = pick.upstream && !pick.gone ? ["push", "origin", pick.name] : ["push", "-u", "origin", pick.name];
  if (!(await confirmPick(`Push ${pick.name}?`, `git ${args.join(" ")}`))) return;
  const pushing = toast.loading(`Pushing ${pick.name}…`);
  const r = await git(root, args, 180);
  if (r.ok) toast.success(`Pushed ${pick.name}`, { id: pushing });
  else toast.error(`Couldn't push ${pick.name}`, { id: pushing, description: r.stderr.trim().slice(0, 300) });
}

export const GIT_EXTRA_ACTIONS_8 = [
  { id: "git.publish", label: "Git: Put this folder on GitHub (init, first commit, create repo, push)…", keywords: ["init", "publish", "new repo", "gh repo create", "upload", "github", "first commit"], run: () => void publishToGitHub() },
  { id: "git.lineEndings", label: "Git: Fix line endings (CRLF / LF)…", keywords: ["crlf", "lf", "eol", "gitattributes", "renormalize", "autocrlf", "windows"], run: () => void fixLineEndings() },
  { id: "git.fixAuthor", label: "Git: Fix the author of unpushed commits…", keywords: ["author", "email", "identity", "reset-author", "wrong email", "amend"], run: () => void fixUnpushedAuthor() },
  { id: "git.detached", label: "Git: Leave detached HEAD (branch here or go back)…", keywords: ["detached", "head", "lost commits", "orphan", "checkout"], run: () => void leaveDetachedHead() },
  { id: "git.unpushed", label: "Git: Unpushed work on every branch…", keywords: ["unpushed", "ahead", "not pushed", "backup", "forgot to push", "local only"], run: () => void unpushedWork() },
];
