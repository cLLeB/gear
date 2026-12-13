// Git workflows, part ten: keep a fork in sync, rename master to main, and
// work out why pushing or pulling asks for credentials or is refused.

import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { native } from "@/modules/ai/lib/native";
import { confirmPick, quickPick } from "@/modules/quick-pick";
import { baseFromRemoteHead } from "./branches";
import { type AuthProblem, diagnoseAuth, parseRemoteUrl, switchProtocol } from "./extras10";
import { git, gitOrToast, requireRepo } from "./gitCli";

const hasGh = () => invoke<string | null>("lsp_detect", { command: "gh" }).then(Boolean).catch(() => false);

async function originInfo(root: string) {
  const url = (await git(root, ["remote", "get-url", "origin"])).stdout.trim();
  return url ? { url, info: parseRemoteUrl(url) } : null;
}

/** Bring a fork's default branch up to date with the repository it was forked from. */
export async function syncFork(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const origin = await originInfo(root);
  if (!origin?.info) return void toast.error("No origin remote to sync");
  const syncing = toast.loading("Syncing the fork…");
  let upstreamUrl = (await git(root, ["remote", "get-url", "upstream"])).stdout.trim();
  if (!upstreamUrl && origin.info.host === "github.com" && (await hasGh())) {
    const parent = await native.runCommand(`gh api repos/${origin.info.owner}/${origin.info.repo} --jq .parent.full_name`, root, 30);
    const full = parent.stdout.trim();
    if (parent.exit_code === 0 && full && full !== "null") {
      upstreamUrl = origin.info.protocol === "ssh" ? `git@github.com:${full}.git` : `https://github.com/${full}.git`;
      await git(root, ["remote", "add", "upstream", upstreamUrl]);
    }
  }
  if (!upstreamUrl) return void toast.error("Couldn't tell which repository this was forked from", { id: syncing, description: "Add it as a remote named upstream (Git: Remotes…), then try again." });
  const fetched = await git(root, ["fetch", "--quiet", "upstream"], 120);
  if (!fetched.ok) return void toast.error("Couldn't fetch upstream", { id: syncing, description: fetched.stderr.trim().slice(0, 300) });
  await git(root, ["remote", "set-head", "upstream", "--auto"]);
  const head = await git(root, ["symbolic-ref", "--quiet", "refs/remotes/upstream/HEAD"]);
  const base = (head.ok && baseFromRemoteHead(head.stdout)) || "main";
  const here = (await git(root, ["branch", "--show-current"])).stdout.trim();
  // Fast-forward the local default branch: in place when it's checked out, by refspec otherwise.
  const ff = here === base ? await git(root, ["merge", "--ff-only", `upstream/${base}`], 120) : await git(root, ["fetch", "upstream", `${base}:${base}`], 120);
  if (!ff.ok) {
    return void toast.error(`${base} has commits upstream doesn't`, { id: syncing, description: `It can't simply move forward. Use Git: Update this branch from main on ${base} to rebase or merge.` });
  }
  const pushed = await git(root, ["push", "origin", `${base}:${base}`], 120);
  if (!pushed.ok) return void toast.error(`Updated ${base} locally, but couldn't push it to your fork`, { id: syncing, description: pushed.stderr.trim().slice(0, 300) });
  toast.success(`Your fork's ${base} matches upstream`, { id: syncing, description: here !== base ? `Your branch ${here} is unchanged; use Git: Update this branch from main to bring it along.` : undefined });
}

/** master → main, locally, on the remote, and as GitHub's default branch. */
export async function renameMasterToMain(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  if (!(await git(root, ["rev-parse", "--verify", "--quiet", "refs/heads/master"])).ok) return void toast.info("There is no master branch here");
  if ((await git(root, ["rev-parse", "--verify", "--quiet", "refs/heads/main"])).ok) return void toast.error("A main branch already exists");
  const origin = await originInfo(root);
  const gh = origin?.info?.host === "github.com" && (await hasGh());
  const ok = await confirmPick(
    "Rename master to main?",
    "Rename it",
    origin ? `Pushes main${gh ? ", makes it GitHub's default branch" : ""} and then offers to delete master on the remote. Open pull requests against master should be retargeted.` : "Only locally: there is no remote.",
  );
  if (!ok) return;
  if ((await gitOrToast(root, ["branch", "-m", "master", "main"], "Rename")) === null) return;
  if (!origin) return void toast.success("Renamed master to main");
  if ((await gitOrToast(root, ["push", "-u", "origin", "main"], "Push main")) === null) return;
  if (gh && origin.info) {
    const r = await native.runCommand(`gh repo edit ${origin.info.owner}/${origin.info.repo} --default-branch main`, root, 60);
    if (r.exit_code !== 0) toast.error("Couldn't change GitHub's default branch", { description: r.stderr.trim().slice(0, 200) });
  }
  await git(root, ["remote", "set-head", "origin", "--auto"]);
  const del = await confirmPick("Delete master on the remote?", "Delete origin/master", gh ? "main is now the default." : "Make main the default on your host first, or this may be refused.");
  if (del) await gitOrToast(root, ["push", "origin", "--delete", "master"], "Delete master");
  toast.success("master is now main");
}

const ADVICE: Record<Exclude<AuthProblem, "ok">, string> = {
  "https-no-helper": "Git has no saved credentials for this HTTPS remote.",
  "https-gh-logged-out": "The GitHub CLI isn't signed in, so git can't borrow its token.",
  "ssh-no-key": "There is no SSH key for git to offer.",
  "ssh-denied": "The SSH key isn't accepted by the host (not added to your account, or the wrong key).",
  "ssh-host-unknown": "SSH hasn't confirmed this host's fingerprint yet.",
  unknown: "The remote refused, but the reason isn't one of the usual ones.",
};

/** Why can't I push or pull? Diagnose the remote's auth and offer the fix. */
export async function fixAuth(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const origin = await originInfo(root);
  if (!origin?.info) return void toast.error("No origin remote", { description: "Add one with Git: Remotes…" });
  const checking = toast.loading(`Checking access to ${origin.info.host}/${origin.info.owner}/${origin.info.repo}…`);
  const ls = await git(root, ["ls-remote", "--heads", "origin"], 45);
  const helper = (await git(root, ["config", "credential.helper"])).stdout.trim();
  const gh = await hasGh();
  const ghLogged = gh ? (await native.runCommand("gh auth status", root, 20)).exit_code === 0 : null;
  const sshOut = origin.info.protocol === "ssh" ? (await native.runCommand(`ssh -T -o BatchMode=yes -o ConnectTimeout=10 git@${origin.info.host}`, root, 25)).stderr : "";
  toast.dismiss(checking);
  const problem = diagnoseAuth(origin.info, ls.ok, ls.stderr, helper, ghLogged, sshOut);
  if (problem === "ok") return void toast.success(`You can reach ${origin.info.host}`, { description: `Fetching works over ${origin.info.protocol.toUpperCase()}. If a push is refused, check you have write access.` });
  const other = switchProtocol(origin.info);
  const fixes = [
    ...(problem.startsWith("https") && gh ? [{ label: "Sign in with GitHub CLI and let git use it", description: "gh auth login, then gh auth setup-git", value: "gh" }] : []),
    ...(problem === "ssh-host-unknown" ? [{ label: `Confirm ${origin.info.host}'s fingerprint`, description: `ssh -T git@${origin.info.host} in a terminal; answer yes`, value: "known" }] : []),
    ...(problem === "ssh-no-key" || problem === "ssh-denied" ? [{ label: "Create an SSH key and add it to your account", description: gh ? "ssh-keygen, then gh ssh-key add" : "ssh-keygen, then paste the .pub into your account", value: "key" }] : []),
    { label: `Switch origin to ${origin.info.protocol === "https" ? "SSH" : "HTTPS"}`, description: other, value: "switch" },
  ];
  const pick = await quickPick(fixes, { title: ADVICE[problem] });
  if (pick === "gh") app().openTerminal({ cwd: root, command: "gh auth login; gh auth setup-git" });
  else if (pick === "known") app().openTerminal({ cwd: root, command: `ssh -T git@${origin.info.host}` });
  else if (pick === "key") app().openTerminal({ cwd: root, command: gh ? "ssh-keygen -t ed25519; gh ssh-key add $HOME/.ssh/id_ed25519.pub --title Gear" : "ssh-keygen -t ed25519" });
  else if (pick === "switch") {
    if ((await gitOrToast(root, ["remote", "set-url", "origin", other], "Switch remote")) !== null) toast.success(`origin now uses ${other}`, { description: "Run this check again to confirm it works." });
  }
}

export const GIT_EXTRA_ACTIONS_10 = [
  { id: "git.syncFork", label: "Git: Sync my fork with the original repository", keywords: ["fork", "upstream", "sync", "update fork", "behind", "gh repo sync"], run: () => void syncFork() },
  { id: "git.masterToMain", label: "Git: Rename master to main (local, remote and default)…", keywords: ["master", "main", "default branch", "rename"], run: () => void renameMasterToMain() },
  { id: "git.fixAuth", label: "Git: Why can't I push or pull? (fix authentication)…", keywords: ["auth", "credentials", "password", "permission denied", "publickey", "403", "token", "login", "ssh", "https"], run: () => void fixAuth() },
];
