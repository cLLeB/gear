// Pure helpers for git workflows, part ten: forks, remote URLs, auth checks.

export interface RemoteInfo {
  host: string;
  owner: string;
  repo: string;
  protocol: "https" | "ssh";
}

/** A remote URL (https, ssh://, or scp-style) → host, owner, repo. */
export function parseRemoteUrl(url: string): RemoteInfo | null {
  const t = url.trim();
  const https = /^https?:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(t);
  if (https) return { host: https[1], owner: https[2], repo: https[3], protocol: "https" };
  const ssh = /^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(t) ?? /^[^@\s]+@([^:\s]+):([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(t);
  if (ssh) return { host: ssh[1], owner: ssh[2], repo: ssh[3], protocol: "ssh" };
  return null;
}

/** The same repository with the other protocol. */
export function switchProtocol(r: RemoteInfo): string {
  return r.protocol === "https" ? `git@${r.host}:${r.owner}/${r.repo}.git` : `https://${r.host}/${r.owner}/${r.repo}.git`;
}

export type AuthProblem = "https-no-helper" | "https-gh-logged-out" | "ssh-no-key" | "ssh-denied" | "ssh-host-unknown" | "ok" | "unknown";

/**
 * What a failed `git ls-remote` (and, for SSH, `ssh -T`) says about auth.
 * `stderr` is git's, `sshOut` is ssh -T's (GitHub answers "Hi user!" on success).
 */
export function diagnoseAuth(r: RemoteInfo, lsRemoteOk: boolean, stderr: string, helper: string, ghLoggedIn: boolean | null, sshOut: string): AuthProblem {
  if (lsRemoteOk) return "ok";
  const e = `${stderr}\n${sshOut}`.toLowerCase();
  if (r.protocol === "ssh") {
    if (e.includes("host key verification failed") || e.includes("authenticity of host")) return "ssh-host-unknown";
    if (e.includes("no such identity") || e.includes("no identities")) return "ssh-no-key";
    if (e.includes("permission denied (publickey)")) return "ssh-denied";
    return "unknown";
  }
  if (!helper.trim()) return "https-no-helper";
  if (ghLoggedIn === false && r.host === "github.com") return "https-gh-logged-out";
  if (/authentication failed|could not read username|403|401/.test(e)) return ghLoggedIn === false ? "https-gh-logged-out" : "https-no-helper";
  return "unknown";
}
