// Pure helpers for git workflows, part eleven.

/** The message for squash-merging `branch`: a summary line plus each commit's subject. */
export function squashMessage(branch: string, subjects: string[]): string {
  const title = subjects.length === 1 ? subjects[0] : `Merge ${branch} (${subjects.length} commits)`;
  if (subjects.length <= 1) return title;
  return `${title}\n\n${subjects.map((s) => `* ${s}`).join("\n")}\n`;
}

/** Files that look like they shouldn't have been committed (secrets, dependencies, builds, OS junk). */
export function looksAccidental(path: string): string | null {
  const p = path.replace(/\\/g, "/");
  const name = p.split("/").pop() ?? p;
  if (/^\.env(\..+)?$/.test(name) && !/\.(example|sample|template)$/.test(name)) return "environment file (may hold secrets)";
  if (/\.(pem|key|p12|pfx|jks|keystore)$/i.test(name) || /^id_(rsa|ed25519|ecdsa)$/.test(name)) return "private key";
  if (/(^|\/)(node_modules|__pycache__|\.venv|venv|target|dist|build|\.next)\//.test(p)) return "generated or dependency folder";
  if (/^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(name)) return "OS clutter";
  return null;
}

/** The .gitignore line for a path: the folder for dependency/build dirs, else the file. */
export function ignoreLineFor(path: string): string {
  const p = path.replace(/\\/g, "/");
  const dir = /(^|\/)(node_modules|__pycache__|\.venv|venv|target|dist|build|\.next)\//.exec(p);
  if (dir) return `${dir[2]}/`;
  return p.includes("/") ? `/${p}` : p;
}
