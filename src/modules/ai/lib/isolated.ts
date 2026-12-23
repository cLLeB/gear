// Agents that work in their own copy of the project (a git worktree under
// ~/.gear/worktrees), so several can edit at once. What the user allowed or
// forbade in the project holds in its copies too.

export const keyOf = (p: string) => {
  const s = p.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[a-zA-Z]:/.test(s) ? s.toLowerCase() : s;
};

let origins = new Map<string, string>();

export function setOrigins(sessions: readonly { root?: string; copy?: { repo: string } }[]): void {
  origins = new Map(sessions.flatMap((s) => (s.root && s.copy ? [[keyOf(s.root), s.copy.repo] as const] : [])));
}

/** The project a folder is a copy of; the folder itself when it isn't one. */
export const originOf = <T extends string | null>(root: T): T => (root ? ((origins.get(keyOf(root)) as T) ?? root) : root);

/** Changes in a copy are reviewed when they are brought over, not file by file. */
export const isCopyPath = (path: string): boolean => /\/\.gear\/worktrees\//i.test(path.replace(/\\/g, "/"));
