// Ranks passages for a question: by their words (BM25, with camelCase and
// snake_case taken apart), and by meaning when there are vectors for them.

const STOP = new Set("a an and are as at be but by do does for from has have how i if in into is it its of on or that the then this to was we what when where which who why will with you your our can could should would there their them they not no".split(" "));

/** "loadUserSessions" and "sessions loaded by a user" meet in: load, user, session. */
function stem(w: string): string {
  if (w.length <= 3) return w;
  const cut = w.replace(/(?:ies)$/, "y").replace(/(?:sses)$/, "ss").replace(/(?:ations?|ators?|ating|ated)$/, "ate").replace(/(?:ings?|ers?|ors?|ed|es|s)$/, (m, at: number) => (at >= 3 ? "" : m));
  return cut.replace(/([^aeiou])\1$/, "$1").replace(/e$/, "");
}

export function tokens(text: string): string[] {
  const out: string[] = [];
  for (const word of text.match(/[\p{L}\p{N}_$]+/gu) ?? []) {
    if (word.length > 80) continue;
    const parts = word.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[\s_$]+/);
    for (const p of parts) {
      const w = p.toLowerCase();
      if (w.length > 1 && !STOP.has(w)) out.push(stem(w));
    }
    // The whole name counts too, so an exact one wins.
    if (parts.filter(Boolean).length > 1) out.push(word.toLowerCase());
  }
  return out;
}

export interface Passage {
  /** The file or page it comes from. */
  source: string;
  title?: string;
  /** 1-based lines, in a file. */
  from?: number;
  to?: number;
  text: string;
}

interface Entry {
  passage: Passage;
  counts: Map<string, number>;
  length: number;
}

const K1 = 1.4;
const B = 0.6;

export class WordIndex {
  private bySource = new Map<string, Entry[]>();
  private having = new Map<string, number>();
  private count = 0;
  private words = 0;

  get size(): number {
    return this.count;
  }
  sources(): string[] {
    return [...this.bySource.keys()];
  }
  *passages(): Iterable<Passage> {
    for (const list of this.bySource.values()) for (const e of list) yield e.passage;
  }

  remove(source: string): void {
    for (const e of this.bySource.get(source) ?? []) {
      this.count--;
      this.words -= e.length;
      for (const w of e.counts.keys()) {
        const n = (this.having.get(w) ?? 1) - 1;
        if (n) this.having.set(w, n);
        else this.having.delete(w);
      }
    }
    this.bySource.delete(source);
  }

  /** Replaces what was known of this source. */
  put(source: string, passages: readonly Passage[]): void {
    this.remove(source);
    if (!passages.length) return;
    this.bySource.set(
      source,
      passages.map((passage) => {
        const counts = new Map<string, number>();
        // Where something is says what it is about: names count double.
        const names = tokens(`${passage.source} ${passage.title ?? ""}`);
        const all = [...names, ...names, ...tokens(passage.text)];
        for (const w of all) counts.set(w, (counts.get(w) ?? 0) + 1);
        for (const w of counts.keys()) this.having.set(w, (this.having.get(w) ?? 0) + 1);
        this.count++;
        this.words += all.length;
        return { passage, counts, length: all.length };
      }),
    );
  }

  search(query: string, limit: number, within?: (source: string) => boolean): Passage[] {
    const wanted = [...new Set(tokens(query))].filter((w) => this.having.has(w));
    if (!wanted.length) return [];
    const mean = this.words / Math.max(1, this.count);
    const idf = new Map(wanted.map((w) => [w, Math.log(1 + (this.count - (this.having.get(w) ?? 0) + 0.5) / ((this.having.get(w) ?? 0) + 0.5))]));
    const found: { p: Passage; score: number }[] = [];
    for (const [source, list] of this.bySource) {
      if (within && !within(source)) continue;
      for (const e of list) {
        let score = 0;
        let met = 0;
        for (const w of wanted) {
          const n = e.counts.get(w);
          if (!n) continue;
          met++;
          score += (idf.get(w) ?? 0) * ((n * (K1 + 1)) / (n + K1 * (1 - B + (B * e.length) / mean)));
        }
        // One word many times is worth less than many of the words once.
        if (met) found.push({ p: e.passage, score: score * (0.5 + 0.5 * (met / wanted.length)) });
      }
    }
    return found.sort((a, b) => b.score - a.score).slice(0, limit).map((f) => f.p);
  }
}

/** One list from several, by place in each: reciprocal rank fusion. */
export function fuse<T>(lists: readonly (readonly T[])[], limit: number): T[] {
  const score = new Map<T, number>();
  for (const list of lists) list.forEach((x, i) => score.set(x, (score.get(x) ?? 0) + 1 / (60 + i)));
  return [...score].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([x]) => x);
}
