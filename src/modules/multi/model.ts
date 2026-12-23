// Pieces of many files in one tab: which lines of each file are shown.

export interface Span {
  /** 1-based lines, both included. */
  from: number;
  to: number;
}

export interface MultiFile {
  path: string;
  spans: Span[];
}

export interface MultiDoc {
  title: string;
  root: string | null;
  files: MultiFile[];
}

export const CONTEXT = 2;
/** A gap this small is shown rather than folded away: the fold would take as much room. */
const MIN_HIDDEN = 3;

/** Spans in order, with overlapping and touching ones joined. */
export function mergeSpans(spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1];
    if (last && s.from <= last.to + 1) last.to = Math.max(last.to, s.to);
    else out.push({ ...s });
  }
  return out;
}

/** The lines to fold away in a file of `total` lines, leaving `context` lines around each span. */
export function hiddenLines(spans: readonly Span[], total: number, context = CONTEXT): Span[] {
  const shown = mergeSpans(spans.map((s) => ({ from: Math.max(1, Math.min(s.from, total) - context), to: Math.min(total, Math.max(s.to, s.from) + context) })));
  if (!shown.length) return [];
  const out: Span[] = [];
  let next = 1;
  for (const s of [...shown, { from: total + 1, to: total + 1 }]) {
    if (s.from - next >= MIN_HIDDEN) out.push({ from: next, to: s.from - 1 });
    next = s.to + 1;
  }
  return out;
}

export interface PlaceInFile {
  path: string;
  line: number;
  endLine?: number;
}

const key = (p: string) => p.replace(/\\/g, "/").toLowerCase();

/** Places grouped by file, in the order the files first come up. */
export function filesFrom(places: readonly PlaceInFile[]): MultiFile[] {
  const files = new Map<string, MultiFile>();
  for (const p of places) {
    const span = { from: p.line, to: Math.max(p.line, p.endLine ?? p.line) };
    const have = files.get(key(p.path));
    if (have) have.spans.push(span);
    else files.set(key(p.path), { path: p.path, spans: [span] });
  }
  return [...files.values()].map((f) => ({ ...f, spans: mergeSpans(f.spans) }));
}

/** Changed lines in a `git diff` text, per file; deleted files are left out. */
export function placesInDiff(diff: string, root: string): PlaceInFile[] {
  const out: PlaceInFile[] = [];
  let path: string | null = null;
  // Lines left in the hunk, so text that looks like a header is not read as one.
  let left = 0;
  for (const line of diff.split("\n")) {
    if (left > 0) {
      if (/^[+ -]/.test(line)) left -= line[0] === " " ? 2 : 1;
      continue;
    }
    const file = /^\+\+\+ (?:"?b\/(.*?)"?|\/dev\/null)\t?\r?$/.exec(line);
    if (file) path = file[1] === undefined ? null : `${root.replace(/\\/g, "/").replace(/\/+$/, "")}/${unquote(file[1])}`;
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    const count = Number(hunk[3] ?? 1);
    left = Number(hunk[1] ?? 1) + count;
    if (path) out.push({ path, line: Math.max(1, Number(hunk[2])), endLine: Number(hunk[2]) + Math.max(count, 1) - 1 });
  }
  return out;
}

/** Git writes names with unusual letters as octal bytes: caf\303\251.txt. */
function unquote(name: string): string {
  if (!name.includes("\\")) return name;
  const bytes: number[] = [];
  for (let i = 0; i < name.length; i++) {
    const oct = /^\\([0-7]{3})/.exec(name.slice(i, i + 4));
    if (oct) {
      bytes.push(Number.parseInt(oct[1], 8));
      i += 3;
    } else if (name[i] === "\\" && i + 1 < name.length) bytes.push(...new TextEncoder().encode(name[++i]));
    else bytes.push(...new TextEncoder().encode(name[i]));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export const summaryOf = (doc: MultiDoc): string => `${plural(doc.files.reduce((n, f) => n + f.spans.length, 0), "place")} in ${plural(doc.files.length, "file")}`;
