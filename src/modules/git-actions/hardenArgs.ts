// A repository's own .git/config can name programs that git runs while merely
// reading: core.fsmonitor on every status, diff.external and textconv drivers
// on patch output. Same rule as the backend's git/harden.rs, for palette git.

const DIFF_LIKE = new Set(["diff", "show", "log", "whatchanged", "diff-tree", "diff-index", "diff-files"]);
const TEXTCONV_ONLY = new Set(["blame", "annotate"]);
const OPTS_WITH_VALUE = new Set(["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--config-env"]);

export function hardenGitArgs(args: string[]): string[] {
  let sub = 0;
  while (sub < args.length) {
    if (OPTS_WITH_VALUE.has(args[sub])) sub += 2;
    else if (args[sub].startsWith("-")) sub += 1;
    else break;
  }
  if (sub >= args.length) return args;
  const name = args[sub];
  const stashShow = name === "stash" && args[sub + 1] === "show";
  const diffLike = DIFF_LIKE.has(name) || stashShow;
  const rest = args.slice(sub);
  const extra: string[] = [];
  if (diffLike && !rest.includes("--no-ext-diff")) extra.push("--no-ext-diff");
  if ((diffLike || TEXTCONV_ONLY.has(name)) && !rest.includes("--no-textconv")) extra.push("--no-textconv");
  const at = stashShow ? sub + 2 : sub + 1;
  return [...args.slice(0, sub), "-c", "core.fsmonitor=", ...args.slice(sub, at), ...extra, ...args.slice(at)];
}
