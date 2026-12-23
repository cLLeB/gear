// AGENTS.md / CLAUDE.md files in subfolders: their rules apply to that folder,
// so the agent gets them the first time it reads something there. The same goes
// for rule files that name the files they are about: see fileRules.ts.

import { appliesTo, loadFileRules } from "./fileRules";
import { native } from "./native";
import { isInside } from "./permissions";

const FILES = ["AGENTS.md", "CLAUDE.md"];
const CAP = 8_000;

/** Folders from just below the root down to the file's own, nearest last. */
export function foldersBetween(root: string, file: string): string[] {
  const r = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const f = file.replace(/\\/g, "/");
  if (!isInside(f, r)) return [];
  const parts = f.slice(r.length + 1).split("/").slice(0, -1);
  return parts.map((_, i) => `${f.slice(0, r.length)}/${parts.slice(0, i + 1).join("/")}`);
}

/** Rules of the folders above `file` this chat hasn't seen yet; `seen` remembers them. */
export async function rulesFor(root: string | null, file: string, seen: Set<string>): Promise<{ file: string; rules: string }[]> {
  if (!root) return [];
  const out: { file: string; rules: string }[] = [];
  for (const dir of foldersBetween(root, file)) {
    if (seen.has(dir) || /\/(node_modules|\.git|target|dist|vendor)(\/|$)/.test(dir)) continue;
    seen.add(dir);
    for (const name of FILES) {
      const path = `${dir}/${name}`;
      const r = await native.readFile(path).catch(() => null);
      const text = r?.kind === "text" ? r.content.trim() : "";
      // "@AGENTS.md" only points at the file already read.
      if (!text || /^(@\S+\s*)+$/.test(text)) continue;
      out.push({ file: path, rules: text.slice(0, CAP) });
      break;
    }
  }
  if (isInside(file, root)) {
    const f = file.replace(/\\/g, "/");
    const rel = f.slice(root.replace(/[\\/]+$/, "").length + 1);
    for (const r of await loadFileRules(root)) {
      if (r.always || seen.has(r.path) || !appliesTo(r, rel)) continue;
      seen.add(r.path);
      out.push({ file: r.path, rules: r.body.slice(0, CAP) });
    }
  }
  return out;
}
