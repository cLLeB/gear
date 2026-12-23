// AI review of the uncommitted changes or of the whole branch. Findings go to
// the Problems list and are underlined in the files until fixed or dismissed.

import { toast } from "sonner";
import { create } from "zustand";
import { native } from "@/modules/ai/lib/native";
import { branchBase } from "@/modules/ai/lib/mentions";
import { generateOneShot, oneShotUnavailableReason } from "@/modules/ai/lib/oneShot";
import { openTextViewer } from "@/modules/compare/CompareDialog";
import { git, requireRepo } from "@/modules/git-actions/gitCli";
import { showProblems } from "@/modules/problems/check";
import { type Problem, setReport } from "@/modules/problems/store";
import { batches, type FileDiff, type Finding, newFileDiff, numberedDiffs, parseFindings, REVIEW_SYSTEM, reviewPrompt, toReviewProblems } from "./findings";

export const useReview = create<{ running: boolean }>(() => ({ running: false }));

const AT_ONCE = 3;
/** About ten large requests: past this a review is slow and costly, so it says what it left out. */
const MAX_BATCHES = 10;
const MAX_NEW_FILE = 200_000;

async function untracked(root: string): Promise<FileDiff[]> {
  const r = await git(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  const out: FileDiff[] = [];
  for (const path of r.stdout.split("\0").filter(Boolean).slice(0, 100)) {
    const f = await native.readFile(`${root}/${path}`).catch(() => null);
    if (f?.kind === "text" && f.content.length <= MAX_NEW_FILE) out.push(newFileDiff(path, f.content));
  }
  return out;
}

async function changesToReview(root: string, what: "changes" | "branch"): Promise<{ files: FileDiff[]; label: string } | null> {
  // One file at a time: git's output is capped, and a cut diff would be reviewed as if it were whole.
  const read = async (args: string[]) => {
    const names = await git(root, ["diff", "--name-only", "-z", "--relative", "--diff-filter=d", ...args]);
    const paths = names.stdout.split("\0").filter(Boolean);
    const out: FileDiff[][] = [];
    for (let i = 0; i < paths.length; i += AT_ONCE) {
      out.push(...(await Promise.all(paths.slice(i, i + AT_ONCE).map(async (p) => numberedDiffs((await git(root, ["diff", "--no-color", "--relative", ...args, "--", p])).stdout)))));
    }
    return out.flat();
  };
  if (what === "branch") {
    const base = await branchBase(root);
    if (!base) return toast.error("Couldn't find where this branch left the main branch"), null;
    return { files: [...(await read([base.commit])), ...(await untracked(root))], label: `this branch against ${base.name}` };
  }
  const staged = await read(["--cached"]);
  if (staged.length) return { files: staged, label: "staged changes" };
  return { files: [...(await read([])), ...(await untracked(root))], label: "uncommitted changes" };
}

export async function reviewChanges(what: "changes" | "branch"): Promise<void> {
  if (useReview.getState().running) return;
  const why = oneShotUnavailableReason();
  if (why) return void toast.error("AI is not configured", { description: why });
  const root = await requireRepo();
  if (!root) return;
  useReview.setState({ running: true });
  const t = toast.loading("Reading the changes…");
  try {
    const got = await changesToReview(root, what);
    if (!got) return;
    if (!got.files.length) return void toast.info("No changes to review");
    const all = batches(got.files);
    const groups = all.slice(0, MAX_BATCHES);
    const skipped = new Set(all.slice(MAX_BATCHES).flatMap((g) => g.map((f) => f.path)));
    const contents = new Map<string, string>();
    for (const path of new Set(groups.flatMap((g) => g.map((f) => f.path)))) {
      const f = await native.readFile(`${root}/${path}`).catch(() => null);
      if (f?.kind === "text") contents.set(path, f.content);
    }
    const found: Finding[] = [];
    const unread: string[] = [];
    let failed: unknown = null;
    let done = 0;
    let next = 0;
    const say = () => toast.loading(`Reviewing ${got.label}…`, { id: t, description: groups.length > 1 ? `${done} of ${groups.length} parts done` : undefined });
    say();
    await Promise.all(
      Array.from({ length: Math.min(AT_ONCE, groups.length) }, async () => {
        for (let g = groups[next++]; g && !failed; g = groups[next++]) {
          try {
            const reply = await generateOneShot({ system: REVIEW_SYSTEM, prompt: reviewPrompt(g), maxOutputTokens: 8000, temperature: 0.1 });
            const list = parseFindings(reply);
            if (list) found.push(...list);
            else unread.push(reply);
          } catch (e) {
            failed = e;
          }
          done++;
          say();
        }
      }),
    );
    if (failed) throw failed;
    const problems: Problem[] = toReviewProblems(found, root, contents);
    setReport({ id: "ai-review", label: "AI review", problems });
    const left = skipped.size ? `Too much to review at once: ${skipped.size} ${skipped.size === 1 ? "file was" : "files were"} left out (${[...skipped].slice(0, 3).join(", ")}${skipped.size > 3 ? "…" : ""}).` : undefined;
    if (problems.length) {
      toast.success(`${problems.length} ${problems.length === 1 ? "finding" : "findings"} in ${got.label}`, { description: left ?? "Listed in Problems and underlined in the files." });
      showProblems();
    } else if (!unread.length) toast.success(`Nothing to fix in ${got.label}`, { description: left });
    // A model that answered in prose still answered.
    if (unread.length) openTextViewer(`AI review of ${got.label}`, unread.join("\n\n---\n\n"), "review.md");
  } catch (e) {
    toast.error("The review failed", { description: e instanceof Error ? e.message : String(e) });
  } finally {
    toast.dismiss(t);
    useReview.setState({ running: false });
  }
}
