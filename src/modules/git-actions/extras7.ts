// Pure helpers for git workflows, part seven: deleted files, push checks,
// release versions.

import type { LogEntry } from "./extras5";

export interface Deletion {
  path: string;
  /** The commit that deleted it; the file lives on in its parent. */
  sha: string;
  date: string;
  subject: string;
}

/**
 * `git log --diff-filter=D --name-only --format=%x1e%h%x1f%as%x1f%s`: each
 * record is a commit header followed by the paths it deleted. Newest first;
 * a path deleted more than once keeps its latest deletion.
 */
export function parseDeletions(output: string): Deletion[] {
  const out: Deletion[] = [];
  const seen = new Set<string>();
  for (const record of output.replace(/\r/g, "").split("\x1e")) {
    const lines = record.split("\n").filter((l) => l.trim() !== "");
    if (lines.length < 2) continue;
    const [sha = "", date = "", subject = ""] = lines[0].split("\x1f");
    for (const path of lines.slice(1)) {
      if (seen.has(path)) continue;
      seen.add(path);
      out.push({ path, sha: sha.trim(), date: date.trim(), subject: subject.trim() });
    }
  }
  return out;
}

export interface Blob {
  path: string;
  size: number;
}

/**
 * `git rev-list --objects <range>` piped through
 * `git cat-file --batch-check="%(objecttype) %(objectsize) %(rest)"` →
 * blobs at least `minBytes` big, largest first, one entry per path.
 */
export function bigBlobs(batchCheck: string, minBytes: number): Blob[] {
  const byPath = new Map<string, number>();
  for (const line of batchCheck.replace(/\r/g, "").split("\n")) {
    const m = /^blob (\d+) (.+)$/.exec(line);
    if (!m) continue;
    const size = Number(m[1]);
    if (size >= minBytes && size > (byPath.get(m[2]) ?? -1)) byPath.set(m[2], size);
  }
  return [...byPath].map(([path, size]) => ({ path, size })).sort((a, b) => b.size - a.size);
}

export type Bump = "major" | "minor" | "patch";

const CONVENTIONAL = /^(\w+)(?:\([^)]*\))?(!)?:/;

/** What the commits since the last release call for, by Conventional Commits. */
export function bumpFor(entries: LogEntry[]): Bump {
  let bump: Bump = "patch";
  for (const e of entries) {
    const m = CONVENTIONAL.exec(e.subject.trim());
    if ((m && m[2]) || /BREAKING[ -]CHANGE:/.test(e.body)) return "major";
    if (m && m[1].toLowerCase() === "feat") bump = "minor";
  }
  return bump;
}

/**
 * The next version after `lastTag` ("v1.4.2", "0.3.0"); the tag's "v" prefix is
 * kept. Before 1.0 a breaking change bumps the minor version, as semver allows.
 * Null when the tag isn't a version.
 */
export function nextVersion(lastTag: string | null, bump: Bump): string | null {
  if (!lastTag) return bump === "major" ? "v1.0.0" : "v0.1.0";
  const m = /^(v?)(\d+)\.(\d+)\.(\d+)$/.exec(lastTag.trim());
  if (!m) return null;
  const [, prefix, ma, mi, pa] = m;
  let [major, minor, patch] = [Number(ma), Number(mi), Number(pa)];
  const effective = major === 0 && bump === "major" ? "minor" : bump;
  if (effective === "major") [major, minor, patch] = [major + 1, 0, 0];
  else if (effective === "minor") [minor, patch] = [minor + 1, 0];
  else patch += 1;
  return `${prefix}${major}.${minor}.${patch}`;
}

export function humanBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}
