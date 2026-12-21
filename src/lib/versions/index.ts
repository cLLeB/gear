// Runtime and tool versions for generated files (Dockerfiles, CI workflows,
// dev containers). Read synchronously from the last refresh (or the bundled
// snapshot); refreshed in the background once a day.

import { resolveVersions, type Versions } from "./resolve";
import snapshot from "./snapshot.json";

export type { Versions } from "./resolve";

const KEY = "gear.versions.v1";
const MAX_AGE = 24 * 60 * 60 * 1000;

interface Cached {
  fetchedAt: number;
  versions: Versions;
}

function read(): Cached | null {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const c = raw ? (JSON.parse(raw) as Cached) : null;
    return c?.versions?.node ? c : null;
  } catch {
    return null;
  }
}

let current: Versions = read()?.versions ?? (snapshot as Versions);

/** The newest known versions. Never blocks; call {@link refreshVersions} to update. */
export function currentVersions(): Versions {
  return current;
}

/** Major tag for a GitHub Action, e.g. `action("actions/checkout")` → "actions/checkout@v7". */
export function action(repo: string): string {
  const v = current.actions[repo] ?? (snapshot as Versions).actions[repo] ?? "v1";
  return `${repo}@${v}`;
}

let inflight: Promise<Versions> | null = null;

/** Re-reads endoflife.date and GitHub when the cache is older than a day. Never throws. */
export function refreshVersions(force = false): Promise<Versions> {
  const cached = read();
  if (!force && cached && Date.now() - cached.fetchedAt < MAX_AGE) return Promise.resolve(current);
  inflight ??= resolveVersions(async (url) => {
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  })
    .then((v) => {
      current = v;
      try {
        globalThis.localStorage?.setItem(KEY, JSON.stringify({ fetchedAt: Date.now(), versions: v }));
      } catch {
        /* the in-memory copy still applies */
      }
      return v;
    })
    .catch(() => current)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}
