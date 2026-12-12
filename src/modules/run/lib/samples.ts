/**
 * Sample-case testing, the way exercises and contest problems ship them: an
 * input file and the output the program should print for it. Pure — finding
 * the pairs among a folder's names and judging output — so the rules are
 * testable without running anything.
 */

export type SampleCase = {
  /** Shown in the results, e.g. "sum.2" or "input1". */
  name: string;
  /** Path relative to the file's folder. */
  input: string;
  expected: string | null;
};

const EXPECTED_EXTS = ["out", "ans", "expected", "output"];
/** Subfolders searched besides the file's own. */
export const SAMPLE_DIRS = ["tests", "samples", "cases", "test"];

const stripExt = (n: string) => n.replace(/\.[^.]+$/, "");

/**
 * Pairs for `stem` among `names` (entries of the file's folder, and of the
 * sample subfolders as "tests/x.in"):
 *   stem.in → stem.out | .ans | .expected     stem.2.in, stem-2.in, stem_2.in
 *   input.txt → output.txt | expected.txt       input2.txt → output2.txt
 *   tests/1.in → tests/1.out                    (any .in inside a sample folder)
 */
export function findSampleCases(stem: string, names: string[]): SampleCase[] {
  // Matched without case, returned as actually spelled on disk.
  const have = new Map(names.map((n) => [n.toLowerCase(), n]));
  const find = (candidates: string[]) => {
    for (const c of candidates) {
      const real = have.get(c.toLowerCase());
      if (real) return real;
    }
    return null;
  };
  const out: SampleCase[] = [];
  const seen = new Set<string>();
  const add = (name: string, input: string, expected: string | null) => {
    if (seen.has(input.toLowerCase())) return;
    seen.add(input.toLowerCase());
    out.push({ name, input, expected });
  };
  const esc = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const own = new RegExp(`^${esc}(?:[._-](\\w+))?\\.in$`, "i");
  const generic = /^input[._-]?(\d*)\.txt$/i;

  for (const name of names) {
    const slash = name.lastIndexOf("/");
    const dir = slash >= 0 ? name.slice(0, slash + 1) : "";
    const base = name.slice(slash + 1);
    if (own.test(base) || (dir && /\.in$/i.test(base))) {
      const s = stripExt(name);
      add(stripExt(base), name, find(EXPECTED_EXTS.map((e) => `${s}.${e}`)));
      continue;
    }
    const g = generic.exec(base);
    if (g) {
      const n = g[1];
      add(`input${n}`, name, find([`${dir}output${n}.txt`, `${dir}expected${n}.txt`, `${dir}output_${n}.txt`, `${dir}answer${n}.txt`]));
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Line endings, trailing spaces and trailing blank lines never decide a verdict. */
export function normalizeOutput(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n+$/, "");
}

export type Verdict =
  | { kind: "pass" }
  | { kind: "fail"; line: number; expected: string; actual: string }
  | { kind: "noExpected" };

export function judge(actual: string, expected: string | null): Verdict {
  if (expected === null) return { kind: "noExpected" };
  const a = normalizeOutput(actual);
  const e = normalizeOutput(expected);
  if (a === e) return { kind: "pass" };
  const al = a.split("\n");
  const el = e.split("\n");
  let i = 0;
  while (i < al.length && i < el.length && al[i] === el[i]) i++;
  return { kind: "fail", line: i + 1, expected: el[i] ?? "(no more lines)", actual: al[i] ?? "(no more lines)" };
}
