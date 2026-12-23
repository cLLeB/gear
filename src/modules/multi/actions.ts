import { isImagePath } from "@/modules/editor/lib/imageDiff";
import { git, requireRepo } from "@/modules/git-actions/gitCli";
import { byFile, type Problem, useProblems } from "@/modules/problems/store";
import { groupHits } from "@/modules/search/query";
import { useSearchStore } from "@/modules/search/store";
import { toast } from "sonner";
import { type PlaceInFile, placesInDiff } from "./model";
import { openTogether } from "./store";

/** What the search view lists, without the results taken out of it. */
export function editSearchResults(): void {
  const { result, dismissed, opts } = useSearchStore.getState();
  const places = groupHits(result?.hits ?? []).flatMap((g) => (dismissed.has(g.path) ? [] : g.hits.filter((h) => !dismissed.has(`${g.path}:${h.line}`)).map((h) => ({ path: g.path, line: h.line }))));
  if (!places.length) return void toast.info("Search for something first");
  openTogether(`“${opts.text}”`, places);
}

export const editProblems = (problems: readonly Problem[]): void => openTogether("Problems", problems.map((p) => ({ path: p.path, line: p.line })));

/** Every uncommitted change, staged or not, and the new files. */
export async function editChanges(): Promise<void> {
  const root = await requireRepo();
  if (!root) return;
  const args = ["-c", "core.quotepath=false", "diff", "-U0", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];
  const [diff, fresh] = await Promise.all([git(root, [...args, "HEAD"]), git(root, ["ls-files", "--others", "--exclude-standard", "-z"])]);
  // A repository without commits has nothing to compare with.
  const changes = diff.ok ? diff.stdout : (await git(root, [...args, "--cached"])).stdout;
  const places: PlaceInFile[] = placesInDiff(changes, root);
  for (const f of fresh.stdout.split("\0").filter((f) => f && !isImagePath(f))) places.push({ path: `${root}/${f}`, line: 1, endLine: 40 });
  if (!places.length) return void toast.info("No uncommitted changes");
  // The most a command's output holds.
  if (changes.length >= 256 * 1024 - 1024) toast.info("There are too many changes to show them all", { description: "The last files are left out." });
  openTogether("Uncommitted changes", places);
}

export const MULTI_ACTIONS = [
  { id: "multi.search", label: "Search: Edit all results in one tab", keywords: ["multibuffer", "multi file", "together", "search editor", "refactor"], run: editSearchResults },
  { id: "multi.changes", label: "Git: Edit all uncommitted changes in one tab", keywords: ["multibuffer", "review", "diff", "together", "working tree"], run: () => void editChanges() },
  { id: "multi.problems", label: "Problems: Edit all problems in one tab", keywords: ["multibuffer", "errors", "warnings", "together", "fix"], run: () => editProblems(byFile(useProblems.getState()).flatMap((f) => f.problems)) },
];
