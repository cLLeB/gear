/**
 * How to run a Rust file depends on where it sits: a lone `.rs` compiles with
 * rustc, a crate's binary target runs through cargo from that crate's folder,
 * with `--bin` / `--example` picked from the file's place in the layout.
 */

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

/** Folders from the file's own up to (and including) `stopAt`, nearest first. */
export function ancestors(fileDir: string, stopAt: string | null): string[] {
  const out: string[] = [];
  let cur = norm(fileDir);
  const stop = stopAt ? norm(stopAt).toLowerCase() : null;
  while (cur) {
    out.push(cur);
    if (stop && cur.toLowerCase() === stop) break;
    const i = cur.lastIndexOf("/");
    if (i <= 0 || /^[A-Za-z]:$/.test(cur)) break;
    cur = cur.slice(0, i);
  }
  return out;
}

export type RustRun = { command: string; cwd: string };

/**
 * `crateDir` is the nearest folder above the file holding a Cargo.toml, or
 * null. Paths in the result are relative to `cwd` and still unquoted
 * placeholders-free: the caller quotes them.
 */
export function rustRun(filePath: string, crateDir: string | null, quote: (s: string) => string, windows: boolean): RustRun {
  const file = norm(filePath);
  const dir = file.slice(0, file.lastIndexOf("/"));
  const base = file.slice(file.lastIndexOf("/") + 1);
  const stem = base.replace(/\.rs$/, "");
  if (!crateDir) {
    const exe = quote(windows ? `.\\${stem}.exe` : `./${stem}`);
    return { command: `rustc ${quote(base)} -o ${exe} && ${exe}`, cwd: dir };
  }
  const crate = norm(crateDir);
  const rel = file.slice(crate.length + 1);
  let target = "";
  const bin = /^src\/bin\/([^/]+?)(?:\.rs|\/main\.rs)$/.exec(rel);
  const example = /^examples\/([^/]+?)(?:\.rs|\/main\.rs)$/.exec(rel);
  if (bin) target = ` --bin ${quote(bin[1])}`;
  else if (example) target = ` --example ${quote(example[1])}`;
  return { command: `cargo run${target}`, cwd: crate };
}
