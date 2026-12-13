/**
 * Which Python a file should run with. A project's virtualenv beats the
 * system interpreter (its packages are the ones the code imports), and on
 * Windows the `python` that only opens the Microsoft Store is never picked.
 */

export type InterpreterProbe = {
  /** Entry names in a directory, or null when it can't be read. */
  list: (dir: string) => Promise<{ name: string; isDir: boolean }[] | null>;
  /** Absolute path of a program on PATH, or null. */
  which: (program: string) => Promise<string | null>;
};

const VENV_NAMES = [".venv", "venv", "env", ".env"];

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

/** The file's directory and its parents up to the workspace root, nearest first. */
export function searchDirs(fileDir: string, workspaceRoot: string | null): string[] {
  const dir = norm(fileDir);
  const root = workspaceRoot ? norm(workspaceRoot) : null;
  const inside = root !== null && (dir === root || dir.toLowerCase().startsWith(`${root.toLowerCase()}/`));
  if (!inside) return [dir];
  const out: string[] = [];
  let cur = dir;
  while (true) {
    out.push(cur);
    if (cur.length <= root.length) break;
    const up = cur.slice(0, cur.lastIndexOf("/"));
    if (!up || up === cur) break;
    cur = up;
  }
  return out;
}

/** Windows' App Execution Alias that opens the Store instead of running code. */
export function isStoreStub(path: string): boolean {
  return /[\\/]Microsoft[\\/]WindowsApps[\\/]/i.test(path);
}

export async function findVenvPython(
  fileDir: string,
  workspaceRoot: string | null,
  probe: InterpreterProbe,
  windows: boolean,
): Promise<string | null> {
  for (const dir of searchDirs(fileDir, workspaceRoot)) {
    const entries = await probe.list(dir);
    if (!entries) continue;
    for (const name of VENV_NAMES) {
      if (!entries.some((e) => e.isDir && e.name === name)) continue;
      const venv = `${dir}/${name}`;
      // pyvenv.cfg is what makes a folder a virtualenv rather than any "env/".
      const inVenv = await probe.list(venv);
      if (!inVenv?.some((e) => !e.isDir && e.name === "pyvenv.cfg")) continue;
      const binDir = `${venv}/${windows ? "Scripts" : "bin"}`;
      const exe = windows ? "python.exe" : "python";
      const bins = await probe.list(binDir);
      if (bins?.some((e) => e.name === exe)) return `${binDir}/${exe}`;
    }
  }
  return null;
}

/**
 * `target` as seen from `from`, when both sit on the same drive or root:
 * keeps the echoed command short (`..\.venv\Scripts\python.exe hello.py`
 * instead of two full paths). Null when there is no shared root.
 */
export function relativePath(from: string, target: string, windows: boolean): string | null {
  const a = norm(from).split("/");
  const b = norm(target).split("/");
  const same = (x: string, y: string) => (windows ? x.toLowerCase() === y.toLowerCase() : x === y);
  let i = 0;
  while (i < a.length && i < b.length && same(a[i], b[i])) i++;
  // Nothing shared but the empty segment before a POSIX root: stay absolute.
  if (i === 0 || (i === 1 && a[0] === "")) return null;
  const parts = [...Array(a.length - i).fill(".."), ...b.slice(i)];
  if (parts.length === 0) return null;
  const rel = parts.join(windows ? "\\" : "/");
  // A bare name would be looked up on PATH instead of in the folder.
  return parts[0] === ".." ? rel : windows ? `.\\${rel}` : `./${rel}`;
}

/** The program to put where a preset says `python`. */
export async function pythonInterpreter(
  fileDir: string,
  workspaceRoot: string | null,
  probe: InterpreterProbe,
  windows: boolean,
): Promise<string> {
  const venv = await findVenvPython(fileDir, workspaceRoot, probe, windows);
  if (venv) return venv;
  const python = await probe.which("python");
  if (python && !(windows && isStoreStub(python))) return "python";
  // Windows: the py launcher ships with every python.org install.
  // Elsewhere: many systems only have python3.
  const fallback = windows ? "py" : "python3";
  if (await probe.which(fallback)) return fallback;
  return "python";
}
