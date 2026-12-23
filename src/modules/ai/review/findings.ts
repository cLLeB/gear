// Reviewing a diff: what the model is shown (each line with its number in the
// new file) and reading its findings back onto the right lines.

import type { Problem } from "@/modules/problems/store";

export interface FileDiff {
  /** Relative to the repository, as git writes it. */
  path: string;
  text: string;
}

const SKIP = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|composer\.lock|Gemfile\.lock|go\.sum)$|\.(min\.(js|css)|map|snap|svg)$/i;

const unquote = (p: string) => (p.startsWith('"') ? p.slice(1, -1).replace(/\\(["\\])/g, "$1") : p);

/** The changed files of a diff, each new-file line numbered. Deleted, binary, generated and lock files are left out. */
export function numberedDiffs(diff: string): FileDiff[] {
  const out: FileDiff[] = [];
  for (const part of diff.replace(/\r\n/g, "\n").split(/^(?=diff --git )/m)) {
    const to = /^\+\+\+ (.+?)\t?$/m.exec(part)?.[1];
    if (!to || to === "/dev/null") continue;
    const path = unquote(to).replace(/^b\//, "");
    if (SKIP.test(path)) continue;
    const lines: string[] = [];
    let n = 0;
    let inside = false;
    for (const l of part.split("\n")) {
      const at = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l);
      if (at) {
        n = Number(at[1]);
        inside = true;
        lines.push("…");
      } else if (!inside || l.startsWith("\\")) continue;
      else if (l.startsWith("-")) lines.push(`      ${l}`);
      else if (l.startsWith("+") || l.startsWith(" ")) lines.push(`${String(n++).padStart(5)} ${l}`);
    }
    if (inside) out.push({ path, text: lines.join("\n") });
  }
  return out;
}

/** A file git doesn't know yet, as a diff that adds all of it. */
export const newFileDiff = (path: string, content: string): FileDiff => ({
  path,
  text: content.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").map((l, i) => `${String(i + 1).padStart(5)} +${l}`).join("\n"),
});

/** Files grouped into requests of about `max` characters; one longer file is cut into parts at line ends. */
export function batches(files: readonly FileDiff[], max = 40_000): FileDiff[][] {
  const out: FileDiff[][] = [];
  let now: FileDiff[] = [];
  let size = 0;
  const add = (f: FileDiff) => {
    if (now.length && size + f.text.length > max) {
      out.push(now);
      now = [];
      size = 0;
    }
    now.push(f);
    size += f.text.length;
  };
  for (const f of files) {
    let rest = f.text;
    while (rest.length > max) {
      const cut = rest.lastIndexOf("\n", max);
      const at = cut > 0 ? cut : max;
      add({ path: f.path, text: rest.slice(0, at) });
      rest = rest.slice(at).replace(/^\n/, "");
    }
    if (rest) add({ path: f.path, text: rest });
  }
  if (now.length) out.push(now);
  return out;
}

export const REVIEW_SYSTEM = [
  "You are a careful code reviewer. You are shown changed files; the number before a line is its line number in the new file, + marks an added line and - a removed one.",
  "Report real problems the change introduces: bugs, security holes, races, lost data, missing error handling, broken callers. Leave out style, praise, guesses about code you can't see, and anything a compiler would report.",
  'Reply with only a JSON array, worst first. Each item: {"file": path as given, "line": number of the line the problem is on, "code": that line copied exactly without its number and mark, "severity": "error" for something that will go wrong, "warning" for something that can, "info" for something minor, "problem": what goes wrong and when, in one or two sentences, "fix": what to do, in one sentence}.',
  "Reply with [] when there is nothing worth fixing.",
].join("\n");

export const reviewPrompt = (files: readonly FileDiff[]) => files.map((f) => `File: ${f.path}\n${f.text}`).join("\n\n");

export interface Finding {
  file: string;
  line: number;
  code: string;
  severity: "error" | "warning" | "info";
  message: string;
}

/** The array in a reply that may have a code fence or a sentence around it; null when there is none. */
export function parseFindings(reply: string): Finding[] | null {
  // Text before the array may hold brackets of its own.
  for (let from = reply.indexOf("["); from >= 0; from = reply.indexOf("[", from + 1)) {
    for (let to = reply.lastIndexOf("]"); to > from; to = reply.lastIndexOf("]", to - 1)) {
      let list: unknown;
      try {
        list = JSON.parse(reply.slice(from, to + 1));
      } catch {
        continue;
      }
      if (!Array.isArray(list) || list.some((x) => typeof x !== "object" || x === null)) break;
      return (list as Record<string, unknown>[]).flatMap((x) => {
        const say = [x.problem ?? x.message, x.fix].filter((s): s is string => typeof s === "string" && s.trim() !== "").map((s) => s.trim());
        if (typeof x.file !== "string" || !say.length) return [];
        const severity = x.severity === "error" || x.severity === "info" ? x.severity : "warning";
        return [{ file: x.file, line: Math.max(1, Math.trunc(Number(x.line)) || 1), code: typeof x.code === "string" ? x.code : "", severity, message: say.join(" ") }];
      });
    }
  }
  return null;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Models miscount: the line that holds the quoted code, nearest to the one given. */
export function anchor(content: string, line: number, code: string): number {
  const lines = content.split(/\r?\n/);
  const want = squash(code.split("\n").find((l) => l.trim()) ?? "");
  const at = Math.min(line, lines.length);
  if (!want) return at;
  for (const fits of [(l: string) => squash(l) === want, (l: string) => want.length > 5 && squash(l).includes(want)]) {
    let best = 0;
    lines.forEach((l, i) => {
      if (fits(l) && (!best || Math.abs(i + 1 - at) < Math.abs(best - at))) best = i + 1;
    });
    if (best) return best;
  }
  return at;
}

/** Findings as problems; those about files that weren't in the review are dropped. */
export function toReviewProblems(findings: readonly Finding[], root: string, contents: ReadonlyMap<string, string>): Problem[] {
  const base = root.replace(/[\\/]+$/, "");
  return findings.flatMap((f) => {
    const path = f.file.replace(/\\/g, "/").replace(/^\.\//, "");
    const content = contents.get(path);
    if (content === undefined) return [];
    return [{ path: `${base}/${path}`, line: anchor(content, f.line, f.code), column: 1, severity: f.severity, message: f.message, source: "AI review" }];
  });
}
