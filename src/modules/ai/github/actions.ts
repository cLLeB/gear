// Hands GitHub work to whichever AI is selected: an issue, the review comments
// on this branch's pull request, or its failing CI. Reading only: the AI makes
// the changes here, and pushing stays with the user.

import { toast } from "sonner";
import { shellWord } from "@/lib/shellQuote";
import { native } from "@/modules/ai/lib/native";
import { sendToAi } from "@/modules/ai/lib/sendToAi";
import { git, requireRepo } from "@/modules/git-actions/gitCli";
import { cleanRunLog, GH_PROBLEM_TEXT, ghProblem, ISSUE_FIELDS, parseIssues, parseRuns, RUN_FIELDS, runState } from "@/modules/git-actions/github";
import { quickPick } from "@/modules/quick-pick";
import { failureExcerpt, issueBranch, issueText, OUTSIDE, reviewText, THREADS_QUERY } from "./text";

async function gh(root: string, args: string[], timeoutSecs = 60): Promise<string | null> {
  const r = await native.runCommand(["gh", ...args.map((a) => shellWord(a))].join(" "), root, timeoutSecs);
  if (r.exit_code === 0) return r.stdout;
  const problem = ghProblem(r.exit_code, r.stderr);
  if (problem === "other") toast.error("GitHub didn't answer that", { description: (r.stderr || r.stdout).trim().slice(0, 300) });
  else toast.error(GH_PROBLEM_TEXT[problem].title, { description: GH_PROBLEM_TEXT[problem].description });
  return null;
}

async function loading<T>(label: string, work: () => Promise<T>): Promise<T> {
  const t = toast.loading(label);
  try {
    return await work();
  } finally {
    toast.dismiss(t);
  }
}

const branchOf = async (root: string) => (await git(root, ["branch", "--show-current"])).stdout.trim();

export async function workOnIssue(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const json = await loading("Loading issues…", () => gh(root, ["issue", "list", "--limit", "60", "--json", ISSUE_FIELDS]));
  if (json === null) return;
  const issues = parseIssues(json) ?? [];
  if (!issues.length) return void toast.info("No open issues in this repository");
  const n = await quickPick<number>(
    issues.map((i) => ({ label: `#${i.number} ${i.title}`, description: i.labels.join(", ") || undefined, detail: i.author ? `by ${i.author}` : undefined, value: i.number })),
    { title: "Work on an issue", placeholder: "The AI gets the issue and its comments" },
  );
  if (n === undefined) return;
  const issue = issueText((await loading(`Reading #${n}…`, () => gh(root, ["issue", "view", String(n), "--json", "number,title,body,url,labels,comments"]))) ?? "");
  if (!issue) return;
  const here = await branchOf(root);
  const name = issueBranch(issue.number, issue.title);
  const where = await quickPick<"new" | "here">(
    [
      { label: `New branch: ${name}`, description: `from ${here || "here"}`, value: "new" },
      { label: `Stay on ${here || "the current commit"}`, value: "here" },
    ],
    { title: `#${issue.number} ${issue.title}` },
  );
  if (!where) return;
  if (where === "new") {
    const exists = (await git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`])).ok;
    const r = await git(root, exists ? ["switch", name] : ["switch", "-c", name]);
    if (!r.ok) return void toast.error("Couldn't switch branch", { description: r.stderr.trim().slice(0, 300) });
  }
  sendToAi({ name: `issue #${issue.number}`, text: `${issue.text}\n\n${OUTSIDE}`, prompt: `Work on issue #${issue.number}: understand it, find the relevant code, make the change with tests where the project has them, and check that it works. Don't commit or push.`, send: true });
}

export async function addressReview(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const found = await loading("Reading the review…", async () => {
    const pr = await gh(root, ["pr", "view", "--json", "number,title,url"]);
    if (!pr) return null;
    const { number, title, url } = JSON.parse(pr) as { number: number; title: string; url: string };
    const m = /github[^/]*\/([^/]+)\/([^/]+)\/pull\//.exec(url) ?? /^https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\//.exec(url);
    if (!m) return null;
    const json = await gh(root, ["api", "graphql", "-f", `query=${THREADS_QUERY}`, "-f", `owner=${m[1]}`, "-f", `name=${m[2]}`, "-F", `number=${number}`]);
    const review = json ? reviewText(json) : null;
    return review && { number, title, ...review };
  });
  if (!found) return;
  if (!found.count) return void toast.success(`Nothing unresolved on #${found.number}`);
  sendToAi({ name: `review of #${found.number}`, text: `Pull request #${found.number}: ${found.title}\n\n${found.text}\n\n${OUTSIDE}`, prompt: "Go through the attached review comments. Fix what is right, and for each one you don't change, say why. End with a short list: comment, what you did. Don't commit or push.", send: true });
}

export async function fixCi(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const branch = await branchOf(root);
  const json = await loading("Looking for failed runs…", () => gh(root, ["run", "list", ...(branch ? ["--branch", branch] : []), "--limit", "30", "--json", RUN_FIELDS]));
  if (json === null) return;
  // Only the newest run of each workflow says how it stands now.
  const newest = new Map<string, NonNullable<ReturnType<typeof parseRuns>>[number]>();
  for (const r of parseRuns(json) ?? []) if (!newest.has(r.workflow)) newest.set(r.workflow, r);
  const failed = [...newest.values()].filter((r) => runState(r) === "fail");
  if (!failed.length) return void toast.success(`No failing workflow on ${branch || "this commit"}`);
  const run = failed.length === 1 ? failed[0] : await quickPick(failed.map((r) => ({ label: r.workflow, description: r.title, value: r })), { title: "Which failure?" });
  if (!run) return;
  const log = await loading("Reading the failed log…", () => gh(root, ["run", "view", String(run.id), "--log-failed"], 120));
  if (log === null) return;
  const text = failureExcerpt(cleanRunLog(log));
  if (!text.trim()) return void toast.info("That run has no failed step log", { description: "It may have failed before any step ran." });
  sendToAi({ name: `failed CI: ${run.workflow}`, text: `${run.workflow} failed on ${run.branch}: ${run.title}\n${run.url}\n\n${text}`, prompt: "CI failed with the attached log. Find the cause in this repository, fix it, and check the fix locally the same way CI does. Don't commit or push.", send: true });
}

export const GITHUB_AI_ACTIONS = [
  { id: "ai.issue", label: "AI: Work on a GitHub issue…", keywords: ["github", "issue", "ticket", "bug", "implement"], run: workOnIssue },
  { id: "ai.addressReview", label: "AI: Address the review comments on this branch's pull request", keywords: ["github", "review", "comments", "pr", "feedback", "threads"], run: addressReview },
  { id: "ai.fixCi", label: "AI: Fix this branch's failing CI…", keywords: ["github", "actions", "ci", "workflow", "failed", "build", "checks"], run: fixCi },
];
