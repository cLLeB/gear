// Git workflows, part six: bring a branch up to date with the default
// branch, move commits made on the wrong branch, keep local edits to tracked
// files out of git, find leftover conflict markers, set up commit signing.

import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { IS_WINDOWS } from "@/lib/platform";
import { shellWord } from "@/lib/shellQuote";
import { native } from "@/modules/ai/lib/native";
import { resolveConflicts } from "@/modules/merge/mergeActions";
import { confirmPick, inputBox, quickPick } from "@/modules/quick-pick";
import { writeTerminalClipboard } from "@/modules/terminal/lib/terminalClipboard";
import { baseFromRemoteHead, isValidBranchName } from "./branches";
import { MARKER_PATTERN, markersByFile, parseLocalFlags, parseMarkerHits, publicKeys, sshSigningConfig } from "./extras6";
import { git, gitOrToast, requireRepo } from "./gitCli";

const join = (root: string, rel: string) => `${root.replace(/[\\/]+$/, "")}/${rel}`;

/** git outside any repository (global config), with no working folder to authorize. */
async function gitGlobal(args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const out = await native.runCommand(["git", ...args.map((a) => shellWord(a))].join(" "), null, 30);
  return { ok: out.exit_code === 0, stdout: out.stdout, stderr: out.stderr };
}

async function defaultBranch(root: string): Promise<string | null> {
  const head = await git(root, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
  if (head.ok) return baseFromRemoteHead(head.stdout);
  for (const name of ["main", "master", "trunk", "develop"]) {
    if ((await git(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`])).ok) return name;
  }
  return null;
}

/** Rebase onto (or merge in) the freshly fetched default branch. */
export async function updateFromDefault(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const here = (await git(root, ["branch", "--show-current"])).stdout.trim();
  if (!here) return void toast.error("Not on a branch", { description: "Switch to a branch first (HEAD is detached)." });
  const fetching = toast.loading("Fetching…");
  const fetched = await git(root, ["fetch", "--quiet", "origin"], 90);
  toast.dismiss(fetching);
  if (!fetched.ok) return void toast.error("Fetch failed", { description: fetched.stderr.trim().slice(0, 300) });
  const base = await defaultBranch(root);
  if (!base) return void toast.error("Couldn't tell which branch is the default", { description: "Run git remote set-head origin --auto, then try again." });
  if (base === here) return void toast.info(`You're on ${base}`, { description: "Use Git: Sync to pull it instead." });
  const upstream = `origin/${base}`;
  const behind = (await git(root, ["rev-list", "--count", `HEAD..${upstream}`])).stdout.trim();
  if (behind === "0") return void toast.success(`${here} already has everything from ${upstream}`);
  const how = await quickPick(
    [
      { label: `Rebase ${here} onto ${upstream}`, description: "replays your commits on top; history stays linear", value: "rebase" },
      { label: `Merge ${upstream} into ${here}`, description: "adds a merge commit; nothing is rewritten", value: "merge" },
    ],
    { title: `${here} is ${behind} commit${behind === "1" ? "" : "s"} behind ${upstream}` },
  );
  if (!how) return;
  const r = how === "rebase" ? await git(root, ["rebase", "--autostash", upstream], 180) : await git(root, ["merge", "--autostash", "--no-edit", upstream], 180);
  if (r.ok) return void toast.success(how === "rebase" ? `Rebased ${here} onto ${upstream}` : `Merged ${upstream} into ${here}`);
  const conflicted = (await git(root, ["diff", "--name-only", "--diff-filter=U"])).stdout.trim();
  if (conflicted) {
    toast.error(`${how === "rebase" ? "Rebase" : "Merge"} stopped on conflicts`, {
      description: conflicted.split(/\r?\n/).slice(0, 5).join(", "),
      action: { label: "Resolve", onClick: () => void resolveConflicts() },
    });
  } else {
    toast.error(`${how === "rebase" ? "Rebase" : "Merge"} failed`, { description: (r.stderr || r.stdout).trim().slice(0, 300) });
  }
}

/** Committed on main by mistake: put those commits on a new branch and reset this one. */
export async function moveCommitsToNewBranch(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const here = (await git(root, ["branch", "--show-current"])).stdout.trim();
  if (!here) return void toast.error("Not on a branch");
  const up = await git(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  const base = up.ok ? up.stdout.trim() : null;
  if (!base) return void toast.error(`${here} has no upstream`, { description: "This moves commits that aren't on the remote yet, so the branch needs one." });
  const count = Number((await git(root, ["rev-list", "--count", `${base}..HEAD`])).stdout.trim() || "0");
  if (count === 0) return void toast.info(`No commits on ${here} that aren't on ${base}`);
  const name = await inputBox({
    title: `Move ${count} commit${count === 1 ? "" : "s"} from ${here} to a new branch`,
    placeholder: "feature/my-change",
    prompt: `${here} goes back to ${base}; uncommitted changes come along.`,
    validate: (v) => (isValidBranchName(v.trim()) ? null : "Not a valid branch name"),
  });
  if (!name?.trim()) return;
  const branch = name.trim();
  if ((await git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).ok) return void toast.error(`${branch} already exists`);
  if (!(await confirmPick(`Move ${count} commit${count === 1 ? "" : "s"} to ${branch}?`, "Move them", `${branch} gets the commits; ${here} is reset to ${base}.`))) return;
  if ((await gitOrToast(root, ["branch", branch], "Create branch")) === null) return;
  // --keep refuses to clobber uncommitted changes instead of discarding them.
  if ((await gitOrToast(root, ["reset", "--keep", base], `Reset ${here}`)) === null) return;
  if ((await gitOrToast(root, ["switch", branch], "Switch")) === null) return;
  toast.success(`Moved ${count} commit${count === 1 ? "" : "s"} to ${branch}`, { description: `${here} now matches ${base}. You're on ${branch}.` });
}

/** Keep local edits to tracked files (configs) out of status and commits, and undo that. */
export async function ignoreLocalChanges(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const flagged = parseLocalFlags((await git(root, ["ls-files", "-v"], 60)).stdout);
  const modified = (await git(root, ["diff", "--name-only"])).stdout.replace(/\r/g, "").split("\n").filter(Boolean);
  type Choice = { op: "skip"; path: string } | { op: "unskip"; path: string; kind: "skip-worktree" | "assume-unchanged" };
  const pick = await quickPick<Choice>(
    [
      ...modified.map((f) => ({ label: f, description: "modified — ignore my local changes", value: { op: "skip" as const, path: f } })),
      ...flagged.map((f) => ({ label: f.path, description: `ignored locally (${f.kind}) — track again`, value: { op: "unskip" as const, path: f.path, kind: f.kind } })),
    ],
    { title: "Ignore local changes to a tracked file", emptyText: "No modified or locally ignored files" },
  );
  if (!pick) return;
  if (pick.op === "skip") {
    if ((await gitOrToast(root, ["update-index", "--skip-worktree", "--", pick.path], "Ignore changes")) === null) return;
    toast.success(`Git now ignores your changes to ${pick.path}`, { description: "They stay on disk. Run this again to track them." });
  } else {
    const flag = pick.kind === "assume-unchanged" ? "--no-assume-unchanged" : "--no-skip-worktree";
    if ((await gitOrToast(root, ["update-index", flag, "--", pick.path], "Track again")) === null) return;
    toast.success(`${pick.path} is tracked normally again`);
  }
}

/** Leftover <<<<<<< / >>>>>>> lines in tracked files, from a resolve that missed some. */
export async function findConflictMarkers(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const r = await git(root, ["grep", "-n", "-I", "-E", MARKER_PATTERN], 60);
  const files = markersByFile(parseMarkerHits(r.stdout));
  if (files.length === 0) return void toast.success("No conflict markers in tracked files");
  const pick = await quickPick(
    files.map((f) => ({ label: f.file, description: `${f.count} marker line${f.count === 1 ? "" : "s"} · first at line ${f.line}`, value: f })),
    { title: `Conflict markers left in ${files.length} file${files.length === 1 ? "" : "s"}` },
  );
  if (pick) app().openFile(join(root, pick.file), pick.line);
}

async function listPublicKeys(): Promise<{ dir: string; names: string[] }> {
  const cmd = IS_WINDOWS
    ? "$d = Join-Path $HOME '.ssh'; Write-Output $d; if (Test-Path $d) { Get-ChildItem -LiteralPath $d -Filter *.pub -Name }"
    : 'd="$HOME/.ssh"; echo "$d"; ls -1 "$d" 2>/dev/null | grep "\\.pub$"';
  const out = await native.runCommand(cmd, null, 15);
  const lines = out.stdout.replace(/\r/g, "").split("\n").filter(Boolean);
  return { dir: (lines[0] ?? "").replace(/\\/g, "/"), names: publicKeys(lines.slice(1)) };
}

/** Sign commits and tags with an SSH key (the user's own, or a new one), and offer to register it on GitHub. */
export async function setUpSigning(): Promise<void> {
  const { dir, names } = await listPublicKeys();
  if (!dir) return void toast.error("Couldn't find your home folder");
  const NEW = "__new";
  const choice = await quickPick(
    [
      ...names.map((n) => ({ label: n, description: `${dir}/${n}`, value: `${dir}/${n}` })),
      { label: "Create a new ed25519 key", description: names.length ? "" : "you have no SSH keys yet", value: NEW },
    ],
    { title: "Sign your commits with which SSH key?" },
  );
  if (!choice) return;
  let pub = choice;
  if (choice === NEW) {
    const email = (await gitGlobal(["config", "--global", "user.email"])).stdout.trim() || "gear";
    let file = `${dir}/id_ed25519_signing`;
    for (let i = 2; names.includes(`${file.split("/").pop()}.pub`); i++) file = `${dir}/id_ed25519_signing_${i}`;
    const keygen = `ssh-keygen -t ed25519 -C ${shellWord(email)} -f ${shellWord(file)}`;
    const how = await quickPick(
      [
        { label: "With a passphrase (recommended)", description: "ssh-keygen asks for it in a terminal; then run this command again", value: "terminal" },
        { label: "Without a passphrase", description: "created right away; anyone with the file can sign as you", value: "none" },
      ],
      { title: "Protect the new key?" },
    );
    if (!how) return;
    if (how === "terminal") {
      app().openTerminal({ cwd: null, command: keygen });
      toast.info("Finish creating the key in the terminal", { description: "Then run Git: Set up commit signing again and pick the new key." });
      return;
    }
    // An empty passphrase: Windows PowerShell 5.1 drops '' as a native
    // argument (so '""' it is), while PowerShell 7.3+ passes '' faithfully.
    const command = IS_WINDOWS
      ? `if ($PSVersionTable.PSVersion.Major -ge 7) { ${keygen} -q -N '' } else { ${keygen} -q -N '""' }`
      : `${keygen} -q -N ''`;
    const made = await native.runCommand(command, null, 30);
    if (made.exit_code !== 0) return void toast.error("ssh-keygen failed", { description: made.stderr.trim().slice(0, 300) || "Is OpenSSH installed?" });
    pub = `${file}.pub`;
  }
  const scope = await quickPick(
    [
      { label: "For all my repositories", description: "git config --global", value: "--global" },
      { label: "Only this repository", description: "git config --local", value: "--local" },
    ],
    { title: "Where should signing be on?" },
  );
  if (!scope) return;
  const root = scope === "--local" ? await requireRepo() : null;
  if (scope === "--local" && !root) return;
  for (const [key, value] of sshSigningConfig(pub)) {
    const r = root ? await git(root, ["config", scope, key, value]) : await gitGlobal(["config", scope, key, value]);
    if (!r.ok) return void toast.error(`Couldn't set ${key}`, { description: r.stderr.trim().slice(0, 300) });
  }
  const gh = await invoke<string | null>("lsp_detect", { command: "gh" }).catch(() => null);
  const keyText = (await native.runCommand(IS_WINDOWS ? `Get-Content -Raw -LiteralPath '${pub}'` : `cat '${pub}'`, null, 10)).stdout.trim();
  const next = await quickPick(
    [
      ...(gh ? [{ label: "Add it to GitHub as a signing key", description: "gh ssh-key add --type signing", value: "gh" }] : []),
      { label: "Copy the public key", description: "paste it under GitHub/GitLab → SSH keys → Signing key", value: "copy" },
      { label: "Done", value: "done" },
    ],
    { title: "Commits will be signed. So they show as Verified:" },
  );
  if (next === "gh") {
    const r = await native.runCommand(`gh ssh-key add '${pub}' --type signing --title 'Gear signing key'`, null, 60);
    if (r.exit_code === 0) toast.success("Added to GitHub as a signing key");
    else toast.error("gh couldn't add the key", { description: `${r.stderr.trim().slice(0, 200)}\nIf it asks for a scope: gh auth refresh -s admin:ssh_signing_key` });
  } else if (next === "copy" && keyText) {
    await writeTerminalClipboard(keyText);
    toast.success("Public key copied");
  } else {
    toast.success("Commit signing is on");
  }
}

export const GIT_EXTRA_ACTIONS_6 = [
  { id: "git.updateFromDefault", label: "Git: Update this branch from main (rebase or merge)…", keywords: ["update", "catch up", "origin/main", "rebase onto", "merge main", "behind", "default branch"], run: () => void updateFromDefault() },
  { id: "git.moveCommits", label: "Git: Move unpushed commits to a new branch…", keywords: ["wrong branch", "committed to main", "move", "reset", "oops"], run: () => void moveCommitsToNewBranch() },
  { id: "git.ignoreLocal", label: "Git: Ignore my local changes to a tracked file…", keywords: ["skip-worktree", "assume-unchanged", "local config", "don't commit", "untrack"], run: () => void ignoreLocalChanges() },
  { id: "git.conflictMarkers", label: "Git: Find leftover conflict markers", keywords: ["<<<<<<<", ">>>>>>>", "merge", "markers", "unresolved"], run: () => void findConflictMarkers() },
  { id: "git.signing", label: "Git: Set up commit signing (SSH key)…", keywords: ["sign", "verified", "gpg", "ssh", "signingkey", "gpgsign"], run: () => void setUpSigning() },
];
