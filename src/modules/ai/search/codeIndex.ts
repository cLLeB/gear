// An index of the open project for questions in plain words ("where is the
// login checked?"). Words are always indexed, on this computer. Vectors are
// added when the user has picked who makes them: see embed.ts.

import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { redactSensitive } from "../lib/redact";
import { checkReadable } from "../lib/security";
import { chunk } from "./chunks";
import { embed, type Embedder, useEmbedder } from "./embed";
import { fuse, type Passage, WordIndex } from "./rank";
import { hashOf, likeness, loadVectors, pack, saveVectors, type Vectors } from "./vectors";

interface ChangedTexts {
  files: { path: string; stamp: string; text: string | null }[];
  all: string[];
  more: boolean;
}

class CodeIndex {
  readonly words = new WordIndex();
  private stamps: Record<string, string> = {};
  private looked = 0;
  private reading: Promise<void> | null = null;
  private vectors: Vectors | null = null;
  private vectorsOf = "";
  /** Files the user never lets the AI read. */
  hidden: (path: string) => boolean = () => false;
  constructor(readonly root: string) {}

  /** Takes in what changed on disk. */
  refresh(): Promise<void> {
    if (this.reading) return this.reading;
    if (Date.now() - this.looked < 3_000) return Promise.resolve();
    this.reading = this.read().finally(() => {
      this.reading = null;
      this.looked = Date.now();
    });
    return this.reading;
  }
  private async read(): Promise<void> {
    for (let more = true; more; ) {
      const r = await invoke<ChangedTexts>("fs_changed_texts", { root: this.root, known: this.stamps, workspace: currentWorkspaceEnv() });
      for (const f of r.files) {
        this.stamps[f.path] = f.stamp;
        this.words.put(f.path, f.text === null || generated(f.path, f.text) || !checkReadable(`${this.root}/${f.path}`).ok ? [] : chunk(f.path, f.text));
      }
      const now = new Set(r.all);
      for (const p of Object.keys(this.stamps)) {
        if (now.has(p)) continue;
        delete this.stamps[p];
        this.words.remove(p);
      }
      more = r.more && r.files.length > 0;
      // Lets the window draw in between.
      await new Promise((done) => setTimeout(done));
    }
  }

  /** Makes the vectors that are missing. */
  async fill(e: Embedder, signal?: AbortSignal): Promise<Vectors> {
    const of = `${this.root.toLowerCase()}|${e.provider}|${e.model}`;
    if (this.vectorsOf !== of || !this.vectors) {
      this.vectors = await loadVectors(of);
      this.vectorsOf = of;
    }
    const have = this.vectors;
    const now = new Map<string, Passage>();
    for (const p of this.words.passages()) {
      if (now.size >= MAX_VECTORS) break;
      if (this.hidden(p.source)) continue;
      now.set(mark(p), p);
    }
    const missing = [...now].filter(([h]) => !have.has(h));
    if (missing.length) {
      const show = missing.length > 200;
      try {
        for (let i = 0; i < missing.length; i += SAVE_EVERY) {
          const part = missing.slice(i, i + SAVE_EVERY);
          const vectors = await embed(e, part.map(([, p]) => asSent(p)), { signal, onDone: (n) => show && useIndexing.setState({ done: i + n, of: missing.length }) });
          part.forEach(([h], k) => have.set(h, pack(vectors[k])));
          await saveVectors(of, have);
        }
      } finally {
        useIndexing.setState({ done: 0, of: 0 });
      }
    }
    if (have.size > now.size * 1.5 + 100) {
      for (const h of have.keys()) if (!now.has(h)) have.delete(h);
      await saveVectors(of, have);
    }
    return have;
  }

  async search(query: string, limit: number, within?: (path: string) => boolean, signal?: AbortSignal): Promise<{ found: Passage[]; meaning: boolean; problem?: string }> {
    await this.refresh();
    const allowed = (path: string) => !this.hidden(path) && (!within || within(path));
    const byWord = this.words.search(query, 40, allowed);
    const e = useEmbedder.getState().chosen;
    if (!e) return { found: byWord.slice(0, limit), meaning: false };
    try {
      const [vectors, [q]] = await Promise.all([this.fill(e, signal), embed(e, [query], { asking: true, signal })]);
      const near: { p: Passage; score: number }[] = [];
      for (const p of this.words.passages()) {
        if (!allowed(p.source)) continue;
        const v = vectors.get(mark(p));
        if (v && v.length === q.length) near.push({ p, score: likeness(q, v) });
      }
      near.sort((a, b) => b.score - a.score);
      return { found: fuse([near.slice(0, 40).map((n) => n.p), byWord], limit), meaning: true };
    } catch (err) {
      if (signal?.aborted) throw err;
      return { found: byWord.slice(0, limit), meaning: false, problem: err instanceof Error ? err.message : String(err) };
    }
  }
}

const MAX_VECTORS = 30_000;
const SAVE_EVERY = 1_024;
/** Keys and tokens in the code stay here. */
const asSent = (p: Passage) => redactSensitive(`${p.source}\n${p.text}`).slice(0, 6_000);
const marks = new WeakMap<Passage, string>();
function mark(p: Passage): string {
  let m = marks.get(p);
  if (!m) marks.set(p, (m = hashOf(asSent(p))));
  return m;
}
/** Lock files, bundles and the like answer no question. */
const generated = (path: string, text: string) => /(^|\/)(package-lock\.json|[\w.-]+\.lock|pnpm-lock\.yaml|go\.sum)$|\.(min\.\w+|map|snap|svg)$/i.test(path) || text.length / (text.split("\n", 2000).length || 1) > 400;

/** Progress of a first run over a big project; `of` is 0 when idle. */
export const useIndexing = create<{ done: number; of: number }>(() => ({ done: 0, of: 0 }));

const indexes = new Map<string, CodeIndex>();
export function indexOf(root: string): CodeIndex {
  const key = root.replace(/\\/g, "/").replace(/\/+$/, "");
  let i = indexes.get(key);
  if (!i) {
    // A few projects at most stay in memory.
    if (indexes.size >= 3) indexes.delete(indexes.keys().next().value as string);
    indexes.set(key, (i = new CodeIndex(key)));
  }
  return i;
}
