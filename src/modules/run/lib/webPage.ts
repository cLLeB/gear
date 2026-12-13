/**
 * Running a web page: serve its folder tree over HTTP (so fetch(), modules
 * and relative assets behave as they will online, unlike file://) from the
 * Run panel, then show the page in Gear's browser pane.
 */

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

export type WebServe = { command: string; cwd: string; url: string };

/**
 * Served from the workspace root when the page is inside it (so "../css/x.css"
 * and "/assets/y.png" resolve), else from the page's own folder. Python's
 * http.server when there is a Python, else npx http-server.
 */
export function webServe(filePath: string, workspaceRoot: string | null, python: string | null, hasNode: boolean, port: number): WebServe | null {
  const file = norm(filePath);
  const dir = file.slice(0, file.lastIndexOf("/"));
  const root = workspaceRoot ? norm(workspaceRoot) : null;
  const inside = root !== null && file.toLowerCase().startsWith(`${root.toLowerCase()}/`);
  const cwd = inside ? root : dir;
  const rel = file.slice(cwd.length + 1);
  const url = `http://127.0.0.1:${port}/${rel.split("/").map(encodeURIComponent).join("/")}`;
  if (python) return { command: `${python} -m http.server ${port} --bind 127.0.0.1`, cwd, url };
  if (hasNode) return { command: `npx --yes http-server -p ${port} -a 127.0.0.1 -c-1 .`, cwd, url };
  return null;
}

/** A port in 8100–8899, away from the 8000/8080 that dev servers usually take. */
export function pickPort(random: () => number = Math.random): number {
  return 8100 + Math.floor(random() * 800);
}
