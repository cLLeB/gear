// One line under a long turn of the agent's, so a user coming back can see
// what happened without reading it all: how long, commands, edits, commits.

import type { Item } from "./protocol";

export interface TurnSummary {
  ms?: number;
  commands: number;
  failed: number;
  files: number;
  commits: number;
}

const COMMIT = /\bgit\b[^|;&\n]*\bcommit\b/;

/** What the turn that ends at `end` did; null when it was a short one, not worth a line. */
export function summarizeTurn(items: readonly Item[], end: number): TurnSummary | null {
  let start = end;
  while (start > 0 && items[start - 1].kind !== "user") start--;
  const asked = start > 0 ? items[start - 1] : null;
  const ms = asked?.kind === "user" ? asked.took : undefined;
  let commands = 0;
  let failed = 0;
  let commits = 0;
  let tools = 0;
  const files = new Set<string>();
  for (const it of items.slice(start, end + 1)) {
    if (it.kind !== "tool") continue;
    tools++;
    if (it.toolKind === "execute") {
      commands++;
      if (it.status === "failed") failed++;
      if (it.status === "completed" && COMMIT.test(it.title)) commits++;
    }
    if (it.toolKind === "edit" || it.toolKind === "delete" || it.toolKind === "move")
      for (const p of [...it.diffs.map((d) => d.path), ...it.locations.map((l) => l.path)]) files.add(p.replace(/\\/g, "/").toLowerCase());
  }
  if (tools < 3 && (ms ?? 0) < 60_000) return null;
  return { ...(ms !== undefined ? { ms } : {}), commands, failed, files: files.size, commits };
}

/** "23m", "1h 5m", "45s". */
export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** "Worked 23m · 14 commands, 2 failed · 6 files edited · 3 commits". */
export function summaryText(t: TurnSummary): string {
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  return [
    t.ms !== undefined ? `Worked ${duration(t.ms)}` : null,
    t.commands ? `${n(t.commands, "command")}${t.failed ? `, ${t.failed} failed` : ""}` : null,
    t.files ? `${n(t.files, "file")} edited` : null,
    t.commits ? n(t.commits, "commit") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
