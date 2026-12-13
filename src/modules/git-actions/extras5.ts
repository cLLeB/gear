// Pure helpers for git workflows, part five: merge previews, changelogs.

export interface MergePreview {
  clean: boolean;
  /** Tree the merge would produce (clean or with conflict markers). */
  tree: string | null;
  /** Files that would conflict, repo-relative. */
  conflicts: string[];
}

/**
 * Output of `git merge-tree --write-tree --name-only --no-messages A B`:
 * the result tree's id, then (on conflict, exit 1) one conflicted path per
 * line. Null when git didn't understand the command (older than 2.38) or
 * failed for another reason.
 */
export function parseMergeTree(stdout: string, exitCode: number | null): MergePreview | null {
  if (exitCode !== 0 && exitCode !== 1) return null;
  const lines = stdout.replace(/\r\n?/g, "\n").split("\n");
  const tree = lines[0]?.trim() ?? "";
  if (!/^[0-9a-f]{40,64}$/.test(tree)) return null;
  const conflicts: string[] = [];
  for (const line of lines.slice(1)) {
    if (line.trim() === "") break;
    if (!conflicts.includes(line)) conflicts.push(line);
  }
  return { clean: exitCode === 0, tree, conflicts };
}

export interface LogEntry {
  sha: string;
  subject: string;
  body: string;
}

const SECTIONS: { types: string[]; title: string }[] = [
  { types: ["feat"], title: "Features" },
  { types: ["fix"], title: "Bug fixes" },
  { types: ["perf"], title: "Performance" },
  { types: ["refactor"], title: "Refactoring" },
  { types: ["docs"], title: "Documentation" },
];
const HIDDEN = new Set(["chore", "ci", "build", "test", "style"]);

const CONVENTIONAL = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/;

/**
 * A Markdown changelog from commit subjects. Conventional commits are grouped
 * (features, fixes, …) with their scope in bold; breaking changes get their own
 * section; chores, CI, build and test commits are left out unless that leaves
 * nothing; anything else goes under "Other changes".
 */
export function buildChangelog(entries: LogEntry[], heading: string): string {
  const groups = new Map<string, string[]>();
  const breaking: string[] = [];
  const other: string[] = [];
  const hidden: string[] = [];
  for (const e of entries) {
    const m = CONVENTIONAL.exec(e.subject.trim());
    const line = (scope: string | undefined, text: string) => `- ${scope ? `**${scope}:** ` : ""}${text} (${e.sha})`;
    if (!m) {
      other.push(line(undefined, e.subject.trim()));
      continue;
    }
    const [, type, scope, bang, text] = m;
    const entry = line(scope, text);
    if (bang || /BREAKING[ -]CHANGE:/.test(e.body)) breaking.push(entry);
    const section = SECTIONS.find((s) => s.types.includes(type.toLowerCase()));
    if (section) groups.set(section.title, [...(groups.get(section.title) ?? []), entry]);
    else if (HIDDEN.has(type.toLowerCase())) hidden.push(entry);
    else other.push(entry);
  }
  const out: string[] = [`## ${heading}`, ""];
  const add = (title: string, items: string[]) => {
    if (items.length === 0) return;
    out.push(`### ${title}`, "", ...items, "");
  };
  add("Breaking changes", breaking);
  for (const s of SECTIONS) add(s.title, groups.get(s.title) ?? []);
  add("Other changes", other);
  if (out.length === 2) add("Maintenance", hidden);
  if (out.length === 2) out.push("No changes.", "");
  return out.join("\n").trimEnd() + "\n";
}

/** `%h%x1f%s%x1f%b%x1e` log output → entries. */
export function parseLogRecords(output: string): LogEntry[] {
  return output
    .split("\x1e")
    .map((r) => r.replace(/^\s+/, ""))
    .filter(Boolean)
    .map((r) => {
      const [sha = "", subject = "", body = ""] = r.split("\x1f");
      return { sha: sha.trim(), subject: subject.trim(), body: body.trim() };
    })
    .filter((e) => e.sha);
}
