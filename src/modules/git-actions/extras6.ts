// Pure helpers for git workflows, part six: locally ignored files, leftover
// conflict markers, commit signing.

export interface LocalFlag {
  path: string;
  kind: "skip-worktree" | "assume-unchanged";
}

/**
 * `git ls-files -v` tags each tracked file: "S" means skip-worktree, a
 * lowercase tag means assume-unchanged. Only flagged files are returned.
 */
export function parseLocalFlags(output: string): LocalFlag[] {
  const out: LocalFlag[] = [];
  for (const raw of output.replace(/\r/g, "").split("\n")) {
    if (raw.length < 3 || raw[1] !== " ") continue;
    const tag = raw[0];
    const path = raw.slice(2);
    if (tag === "S" || tag === "s") out.push({ path, kind: "skip-worktree" });
    else if (tag >= "a" && tag <= "z") out.push({ path, kind: "assume-unchanged" });
  }
  return out;
}

export interface MarkerHit {
  file: string;
  line: number;
  text: string;
}

/** `git grep -n` output ("path:line:text") for conflict markers → hits. */
export function parseMarkerHits(output: string): MarkerHit[] {
  const hits: MarkerHit[] = [];
  for (const raw of output.replace(/\r/g, "").split("\n")) {
    const m = /^(.+?):(\d+):(.*)$/.exec(raw);
    if (m) hits.push({ file: m[1], line: Number(m[2]), text: m[3] });
  }
  return hits;
}

/** The pattern for real conflict markers: 7 of < or > at line start, then a space or the end. */
export const MARKER_PATTERN = "^(<<<<<<<|>>>>>>>)( |$)";

/** Group hits per file, keeping the first line of each for jumping. */
export function markersByFile(hits: MarkerHit[]): { file: string; line: number; count: number }[] {
  const map = new Map<string, { file: string; line: number; count: number }>();
  for (const h of hits) {
    const e = map.get(h.file);
    if (e) e.count++;
    else map.set(h.file, { file: h.file, line: h.line, count: 1 });
  }
  return [...map.values()];
}

/** The git config lines that make commits and tags SSH-signed with `publicKeyPath`. */
export function sshSigningConfig(publicKeyPath: string): [string, string][] {
  return [
    ["gpg.format", "ssh"],
    ["user.signingkey", publicKeyPath.replace(/\\/g, "/")],
    ["commit.gpgsign", "true"],
    ["tag.gpgsign", "true"],
  ];
}

/** Public key files from a listing of ~/.ssh, preferring ed25519. */
export function publicKeys(names: string[]): string[] {
  const rank = (n: string) => (n.includes("ed25519") ? 0 : n.includes("ecdsa") ? 1 : 2);
  return names.filter((n) => n.endsWith(".pub")).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
