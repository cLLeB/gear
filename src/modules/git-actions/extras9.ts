// Pure helpers for git workflows, part nine: cloning, the last pull/merge,
// comparing refs.

/**
 * What the user typed → a clone URL: full URLs and scp-style addresses as
 * they are; "owner/repo" (or github.com/owner/repo) means GitHub.
 */
export function cloneUrl(input: string): string | null {
  const t = input.trim().replace(/\/+$/, "");
  if (!t) return null;
  if (/^(https?|ssh|git|file):\/\//.test(t) || /^[\w.-]+@[\w.-]+:/.test(t)) return t;
  const gh = /^(?:github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(t);
  return gh ? `https://github.com/${gh[1]}/${gh[2]}.git` : null;
}

/** The folder git clone creates for a URL. */
export function cloneDirName(url: string): string {
  const last = url.replace(/\/+$/, "").split(/[/:]/).pop() ?? "repo";
  return last.replace(/\.git$/, "") || "repo";
}

export interface Integration {
  /** HEAD before the pull / merge / rebase. */
  before: string;
  /** HEAD right after it. */
  after: string;
  /** "pull", "merge feature", "pull --rebase (finish)", … */
  action: string;
}

/**
 * The most recent pull, merge or finished rebase in `git reflog --format=%H%x09%gs`
 * output (newest first): its result and the HEAD it started from.
 */
export function lastIntegration(reflog: string): Integration | null {
  const entries = reflog
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.split("\t"))
    .filter((p) => p.length >= 2 && /^[0-9a-f]{4,64}$/.test(p[0]));
  for (let i = 0; i < entries.length; i++) {
    const [sha, subject] = entries[i];
    const isPull = /^pull\b/.test(subject) && !/^pull[^:]*\(start\)|^pull[^:]*\(pick\)/.test(subject);
    const isMerge = /^merge\b/.test(subject);
    const isRebaseEnd = /^rebase[^:]*\(finish\)/.test(subject);
    if (!isPull && !isMerge && !isRebaseEnd) continue;
    if (isRebaseEnd || /\(finish\)/.test(subject)) {
      // A rebase writes start/pick entries below its finish; the HEAD before is under "(start)".
      for (let j = i + 1; j < entries.length; j++) {
        if (/\(start\)/.test(entries[j][1]) && entries[j + 1]) return { after: sha, before: entries[j + 1][0], action: subject.replace(/:.*$/, "") };
      }
      return null;
    }
    const prev = entries[i + 1];
    return prev ? { after: sha, before: prev[0], action: subject.replace(/:.*$/, "") } : null;
  }
  return null;
}

export interface NameStatus {
  status: string;
  path: string;
  oldPath?: string;
}

/** `git diff --name-status -M A B` lines. */
export function parseNameStatus(output: string): NameStatus[] {
  return output
    .replace(/\r/g, "")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [code = "", a = "", b] = line.split("\t");
      const status = code[0] ?? "?";
      return b ? { status, path: b, oldPath: a } : { status, path: a };
    });
}
