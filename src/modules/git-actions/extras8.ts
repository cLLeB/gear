// Pure helpers for git workflows, part eight: unpushed branches, line
// endings, repository names.

export interface UnpushedBranch {
  name: string;
  upstream: string | null;
  /** Commits not on the upstream; null when there is no upstream to compare. */
  ahead: number | null;
  gone: boolean;
}

/**
 * `git for-each-ref --format=%(refname:short)%09%(upstream:short)%09%(upstream:track,nobracket) refs/heads`
 * → branches holding work the remote doesn't have: ahead of their upstream,
 * without one, or whose upstream was deleted.
 */
export function parseUnpushed(output: string): UnpushedBranch[] {
  const out: UnpushedBranch[] = [];
  for (const line of output.replace(/\r/g, "").split("\n")) {
    if (!line.trim()) continue;
    const [name = "", upstream = "", track = ""] = line.split("\t");
    const ahead = /ahead (\d+)/.exec(track);
    const gone = track.trim() === "gone";
    if (!upstream) out.push({ name, upstream: null, ahead: null, gone: false });
    else if (gone) out.push({ name, upstream, ahead: null, gone: true });
    else if (ahead) out.push({ name, upstream, ahead: Number(ahead[1]), gone: false });
  }
  return out;
}

export interface EolEntry {
  path: string;
  /** How the file is stored in the repository: lf, crlf, mixed, none (binary/empty). */
  index: string;
  /** How it is on disk. */
  worktree: string;
  attr: string;
}

/** `git ls-files --eol` lines: "i/lf    w/crlf  attr/text=auto  \tpath". */
export function parseEol(output: string): EolEntry[] {
  const out: EolEntry[] = [];
  for (const line of output.replace(/\r/g, "").split("\n")) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const fields = line.slice(0, tab).trim().split(/\s+/);
    const get = (prefix: string) => fields.find((f) => f.startsWith(prefix))?.slice(prefix.length) ?? "";
    out.push({ path: line.slice(tab + 1), index: get("i/"), worktree: get("w/"), attr: get("attr/") });
  }
  return out;
}

/** Files stored in the repository with CRLF or mixed endings: the ones that make diffs noisy across systems. */
export function eolProblems(entries: EolEntry[]): EolEntry[] {
  return entries.filter((e) => e.index === "crlf" || e.index === "mixed");
}

/** A GitHub-acceptable repository name from a folder name. */
export function repoNameFor(folder: string): string {
  const base = folder.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() ?? "";
  const name = base
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return name || "my-project";
}
