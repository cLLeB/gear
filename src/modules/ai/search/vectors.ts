// Vectors by the text they were made from, kept between runs so that only
// changed passages are sent again. A byte per number is precise enough.

export function pack(v: Float32Array): Int8Array {
  let most = 0;
  for (const x of v) most = Math.max(most, Math.abs(x));
  const out = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = Math.round((v[i] / (most || 1)) * 127);
  return out;
}

/** The cosine of the angle between them. */
export function likeness(a: Float32Array, b: Int8Array): number {
  let dot = 0;
  let bb = 0;
  for (let i = 0; i < b.length; i++) {
    dot += a[i] * b[i];
    bb += b[i] * b[i];
  }
  return dot / (Math.sqrt(bb) || 1);
}

/** Tells texts apart (FNV-1a, twice). */
export function hashOf(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}${text.length.toString(36)}`;
}

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open("gear-search", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("vectors");
      r.result.createObjectStore("docs");
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return opening;
}
export async function stored<T>(store: "vectors" | "docs", mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const r = run(d.transaction(store, mode).objectStore(store));
    r.onsuccess = () => resolve(r.result as T);
    r.onerror = () => reject(r.error);
  });
}

export type Vectors = Map<string, Int8Array>;
export const loadVectors = async (key: string): Promise<Vectors> => (await stored<Vectors | undefined>("vectors", "readonly", (s) => s.get(key)).catch(() => undefined)) ?? new Map();
export const saveVectors = (key: string, v: Vectors): Promise<unknown> => stored("vectors", "readwrite", (s) => s.put(v, key)).catch(() => {});
