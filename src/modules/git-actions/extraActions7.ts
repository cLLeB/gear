// Git workflows, part seven: bring back a deleted file, check a push before
// it's rejected, export a snapshot, tag the next release.

import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { shellWord } from "@/lib/shellQuote";
import { native } from "@/modules/ai/lib/native";
import { confirmPick, inputBox, quickPick } from "@/modules/quick-pick";
import { buildChangelog, parseLogRecords } from "./extras5";
import { MARKER_PATTERN, markersByFile, parseMarkerHits } from "./extras6";
import { bigBlobs, bumpFor, humanBytes, nextVersion, parseDeletions } from "./extras7";
import { git, gitOrToast, requireRepo } from "./gitCli";

const join = (root: string, rel: string) => `${root.replace(/[\\/]+$/, "")}/${rel}`;

/** Pick a file deleted somewhere in history and restore it as it was just before. */
export async function restoreDeletedFile(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const out = await gitOrToast(root, ["log", "--diff-filter=D", "--name-only", "--format=%x1e%h%x1f%as%x1f%s", "-n", "500"], "Read history");
  if (out === null) return;
  const deleted = parseDeletions(out);
  if (deleted.length === 0) return void toast.info("No deleted files in recent history");
  const pick = await quickPick(
    deleted.map((d) => ({ label: d.path, description: `deleted ${d.date} in ${d.sha} · ${d.subject}`, keywords: [d.subject], value: d })),
    { title: "Restore which deleted file?" },
  );
  if (!pick) return;
  const exists = await git(root, ["ls-files", "--error-unmatch", "--", pick.path]);
  if (exists.ok && !(await confirmPick(`${pick.path} exists again`, "Overwrite it with the deleted version", `Restores it as it was before ${pick.sha}.`))) return;
  if ((await gitOrToast(root, ["checkout", `${pick.sha}^`, "--", pick.path], "Restore")) === null) return;
  toast.success(`Restored ${pick.path}`, { description: `As it was before ${pick.sha}. It is staged; commit it to keep it.` });
  app().openFile(join(root, pick.path));
}

const GITHUB_LIMIT = 100 * 1024 * 1024;
const WARN_SIZE = 50 * 1024 * 1024;

/** The checks a remote would fail a push on, run before pushing. */
export async function checkPush(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const branch = (await git(root, ["branch", "--show-current"])).stdout.trim();
  if (!branch) return void toast.error("Not on a branch");
  const checking = toast.loading("Checking what this push would send…");
  await git(root, ["fetch", "--quiet"], 60);
  const up = await git(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  const upstream = up.ok ? up.stdout.trim() : null;
  const findings: { ok: boolean; label: string; detail: string; open?: () => void }[] = [];
  let range = upstream ? `${upstream}..HEAD` : "HEAD";
  if (!upstream) {
    findings.push({ ok: true, label: "No upstream yet", detail: `the first push creates origin/${branch} (git push -u origin ${branch})` });
    const head = await git(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
    if (head.ok) range = `${head.stdout.trim()}..HEAD`;
  } else {
    const behind = Number((await git(root, ["rev-list", "--count", `HEAD..${upstream}`])).stdout.trim() || "0");
    findings.push(
      behind > 0
        ? { ok: false, label: `${behind} commit${behind === 1 ? "" : "s"} behind ${upstream}`, detail: "the push would be rejected; pull or rebase first (Git: Sync)" }
        : { ok: true, label: `Up to date with ${upstream}`, detail: "a fast-forward push" },
    );
  }
  const ahead = Number((await git(root, ["rev-list", "--count", range])).stdout.trim() || "0");
  if (ahead === 0) {
    toast.dismiss(checking);
    return void toast.info("Nothing to push", { description: upstream ? `${branch} has no commits that ${upstream} lacks.` : undefined });
  }
  findings.unshift({ ok: true, label: `${ahead} commit${ahead === 1 ? "" : "s"} to push`, detail: range });

  // Windows PowerShell 5.1 puts a BOM in front of what it pipes to a native
  // program, spoiling the first id; rev-list lists commits before any file,
  // so that first line is a commit and no file is missed.
  const objects = await native.runCommand(`git rev-list --objects ${shellWord(range)} | git cat-file --batch-check=${shellWord("%(objecttype) %(objectsize) %(rest)")}`, root, 120);
  const big = bigBlobs(objects.stdout, WARN_SIZE);
  for (const b of big) {
    const over = b.size >= GITHUB_LIMIT;
    findings.push({ ok: !over, label: `${over ? "Too large for GitHub" : "Large file"}: ${b.path}`, detail: `${humanBytes(b.size)}${over ? " — GitHub rejects files over 100 MB; use Git LFS or drop it from these commits" : " — GitHub warns over 50 MB"}` });
  }
  if (big.length === 0) findings.push({ ok: true, label: "No large files", detail: "nothing over 50 MB in these commits" });

  const changed = (await git(root, ["diff", "--name-only", range.replace("..HEAD", "...HEAD")])).stdout.replace(/\r/g, "").split("\n").filter(Boolean);
  if (changed.length) {
    const hits = markersByFile(parseMarkerHits((await git(root, ["grep", "-n", "-I", "-E", MARKER_PATTERN, "HEAD", "--", ...changed.slice(0, 400)], 60)).stdout.replace(/^HEAD:/gm, "")));
    for (const h of hits) findings.push({ ok: false, label: `Conflict markers in ${h.file}`, detail: `${h.count} marker line${h.count === 1 ? "" : "s"}, first at line ${h.line}`, open: () => app().openFile(join(root, h.file), h.line) });
    if (hits.length === 0) findings.push({ ok: true, label: "No conflict markers", detail: "in the files these commits change" });
  }
  toast.dismiss(checking);
  const problems = findings.filter((f) => !f.ok).length;
  const pick = await quickPick(
    findings.map((f) => ({ label: `${f.ok ? "✓" : "✗"} ${f.label}`, description: f.detail, value: f })),
    { title: problems ? `${problems} problem${problems === 1 ? "" : "s"} before pushing ${branch}` : `${branch} is ready to push` },
  );
  pick?.open?.();
}

/** Zip the committed tree (no untracked files, no .git), like a release download. */
export async function exportSnapshot(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const sha = (await git(root, ["rev-parse", "--short", "HEAD"])).stdout.trim();
  const clean = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const name = clean.split("/").pop() ?? "repo";
  const parent = clean.slice(0, clean.lastIndexOf("/"));
  const dest = await inputBox({ title: "Save the snapshot as", value: `${parent}/${name}-${sha}.zip`, prompt: "The committed files at HEAD — no untracked files, no .git folder." });
  if (!dest?.trim()) return;
  const status = (await git(root, ["status", "--porcelain"])).stdout.trim();
  if ((await gitOrToast(root, ["archive", "--format=zip", `--prefix=${name}/`, "-o", dest.trim(), "HEAD"], "Export")) === null) return;
  toast.success(`Saved ${dest.trim().split(/[\\/]/).pop()}`, { description: status ? "Uncommitted changes were not included." : `Snapshot of ${sha}.` });
}

/** Annotated tag for the next version, worked out from the commits since the last one. */
export async function tagNextRelease(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const last = await git(root, ["describe", "--tags", "--abbrev=0"]);
  const lastTag = last.ok ? last.stdout.trim() : null;
  const log = await gitOrToast(root, ["log", "--no-merges", "--format=%h%x1f%s%x1f%b%x1e", ...(lastTag ? [`${lastTag}..HEAD`] : ["-n", "200"])], "Read history");
  if (log === null) return;
  const entries = parseLogRecords(log);
  if (lastTag && entries.length === 0) return void toast.info(`Nothing new since ${lastTag}`);
  const bump = bumpFor(entries);
  const suggested = nextVersion(lastTag, bump);
  const version = await inputBox({
    title: lastTag ? `Next release after ${lastTag} (${bump}, from ${entries.length} commit${entries.length === 1 ? "" : "s"})` : "First release",
    value: suggested ?? "",
    validate: (v) => (/^\S+$/.test(v.trim()) ? null : "A tag name has no spaces"),
  });
  if (!version?.trim()) return;
  const tag = version.trim();
  if ((await git(root, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`])).ok) return void toast.error(`${tag} already exists`);
  const notes = buildChangelog(entries, tag).replace(/^## .*\n\n/, "");
  if ((await gitOrToast(root, ["tag", "-a", tag, "-m", `${tag}\n\n${notes}`], "Tag")) === null) return;
  const push = await quickPick(
    [
      { label: `Push ${tag} to origin`, value: true },
      { label: "Keep it local for now", value: false },
    ],
    { title: `Tagged ${tag}` },
  );
  if (!push) return void toast.success(`Tagged ${tag}`);
  const r = await git(root, ["push", "origin", tag], 120);
  if (r.ok) toast.success(`Pushed ${tag}`);
  else toast.error(`Couldn't push ${tag}`, { description: r.stderr.trim().slice(0, 300) });
}

export const GIT_EXTRA_ACTIONS_7 = [
  { id: "git.restoreDeleted", label: "Git: Restore a deleted file…", keywords: ["undelete", "recover", "deleted", "lost file", "bring back"], run: () => void restoreDeletedFile() },
  { id: "git.checkPush", label: "Git: Check before pushing (size limits, behind, conflict markers)", keywords: ["push", "rejected", "100 MB", "large file", "lfs", "preflight", "non-fast-forward"], run: () => void checkPush() },
  { id: "git.exportZip", label: "Git: Export a snapshot as .zip…", keywords: ["archive", "zip", "download", "snapshot", "share", "release"], run: () => void exportSnapshot() },
  { id: "git.tagRelease", label: "Git: Tag the next release (version from commits)…", keywords: ["semver", "version", "bump", "release", "tag", "conventional"], run: () => void tagNextRelease() },
];
