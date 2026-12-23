// Every known problem in the project, from the open editors, the language
// servers (which may report on files that aren't open), the last builds and
// checks, and AI reviews. The Problems view and the status bar read it.

import { create } from "zustand";
import type { Severity } from "@/modules/diagnostics";

export interface Problem {
  path: string;
  /** 1-based. */
  line: number;
  column: number;
  severity: Severity;
  message: string;
  source: string;
}

/** Problems a command or an AI reported, shown in the editor as well. */
export interface Report {
  /** What produced it; a new run replaces the last. */
  id: string;
  label: string;
  problems: Problem[];
}

interface State {
  /** Files open in an editor. Present but empty means "open, and clean". */
  editors: Record<string, Problem[]>;
  servers: Record<string, Problem[]>;
  reports: Report[];
}

export const fileKey = (p: string) => {
  const s = p.replace(/\\/g, "/");
  return /^[A-Za-z]:\//.test(s) ? s.toLowerCase() : s;
};

export const useProblems = create<State>(() => ({ editors: {}, servers: {}, reports: [] }));

const put = (map: Record<string, Problem[]>, path: string, list: Problem[] | null) => {
  const next = { ...map };
  if (list) next[fileKey(path)] = list;
  else delete next[fileKey(path)];
  return next;
};

export const setEditorProblems = (path: string, list: Problem[] | null) => useProblems.setState((s) => ({ editors: put(s.editors, path, list) }));
export const setServerProblems = (path: string, list: Problem[]) => useProblems.setState((s) => (list.length || s.servers[fileKey(path)] ? { servers: put(s.servers, path, list.length ? list : null) } : s));

/** A server stopped: what it said about its project no longer holds. */
export function clearServerProblems(root: string): void {
  const under = `${fileKey(root).replace(/\/$/, "")}/`;
  useProblems.setState((s) => ({ servers: Object.fromEntries(Object.entries(s.servers).filter(([k]) => !k.startsWith(under))) }));
}

export function setReport(report: Report): void {
  useProblems.setState((s) => {
    const rest = s.reports.filter((r) => r.id !== report.id);
    return !report.problems.length && rest.length === s.reports.length ? s : { reports: report.problems.length ? [...rest, report] : rest };
  });
}

/** Take problems out of the reports: dismissed, or their line was edited. */
export function dropReported(gone: ReadonlySet<Problem>): void {
  useProblems.setState((s) => ({ reports: s.reports.map((r) => ({ ...r, problems: r.problems.filter((p) => !gone.has(p)) })).filter((r) => r.problems.length) }));
}

export const reportedFor = (reports: readonly Report[], path: string): Problem[] => {
  const k = fileKey(path);
  return reports.flatMap((r) => r.problems.filter((p) => fileKey(p.path) === k));
};

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2, hint: 3 };

export interface FileProblems {
  path: string;
  problems: Problem[];
}

// The same mistake is often reported by the server and by the build, which puts its code in front.
const same = (p: Problem) => `${p.line}\0${p.message.replace(/^(TS\d+|error\[?E?\d*\]?):\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 80).toLowerCase()}`;

/** One list per file, worst first; an open file's live state beats what a server said earlier. */
export function byFile(s: State): FileProblems[] {
  const files = new Map<string, FileProblems>();
  const seen = new Map<string, Set<string>>();
  const add = (p: Problem) => {
    const k = fileKey(p.path);
    const f = files.get(k) ?? { path: p.path, problems: [] };
    const had = seen.get(k) ?? new Set();
    if (had.has(same(p))) return;
    had.add(same(p));
    f.problems.push(p);
    files.set(k, f);
    seen.set(k, had);
  };
  for (const list of Object.values(s.editors)) list.forEach(add);
  for (const [k, list] of Object.entries(s.servers)) if (!(k in s.editors)) list.forEach(add);
  for (const r of s.reports) r.problems.forEach(add);
  for (const f of files.values()) f.problems.sort((a, b) => a.line - b.line || a.column - b.column);
  const worst = (f: FileProblems) => Math.min(...f.problems.map((p) => RANK[p.severity]));
  return [...files.values()].sort((a, b) => worst(a) - worst(b) || a.path.localeCompare(b.path));
}

export function countProblems(files: readonly FileProblems[]): { errors: number; warnings: number; notes: number } {
  const n = { errors: 0, warnings: 0, notes: 0 };
  for (const f of files) for (const p of f.problems) n[p.severity === "error" ? "errors" : p.severity === "warning" ? "warnings" : "notes"]++;
  return n;
}

/** For an AI: where each problem is and what it says. */
export function problemsText(files: readonly FileProblems[], root: string | null, max = 60): string {
  const under = root ? `${fileKey(root).replace(/\/$/, "")}/` : null;
  const rel = (p: string) => (under && fileKey(p).startsWith(under) ? p.replace(/\\/g, "/").slice(under.length) : p.replace(/\\/g, "/"));
  const all = files.flatMap((f) => f.problems.map((p) => `${rel(p.path)}:${p.line}:${p.column}: ${p.severity} (${p.source}): ${p.message}`));
  return all.slice(0, max).join("\n") + (all.length > max ? `\n…and ${all.length - max} more` : "");
}
