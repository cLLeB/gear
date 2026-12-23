// Rule files that say what they are for: Cursor's .cursor/rules, Copilot's
// .github/instructions, Claude Code's .claude/rules, Windsurf's and Gear's own.
// Some always apply, some only to files that match, and some are for the agent
// to open when their description fits.

import { matchGlob } from "@/lib/lang/glob";
import { flag, list, parseFrontmatter, str } from "../custom/frontmatter";
import { native } from "./native";

export interface FileRule {
  /** Relative to the project. */
  path: string;
  body: string;
  /** Files it applies to; none when it isn't about files. */
  globs: string[];
  always: boolean;
  description: string;
}

const PLACES: { dir: string; ends: RegExp }[] = [
  { dir: ".gear/rules", ends: /\.mdc?$/i },
  { dir: ".cursor/rules", ends: /\.mdc?$/i },
  { dir: ".github/instructions", ends: /\.instructions\.md$/i },
  { dir: ".claude/rules", ends: /\.md$/i },
  { dir: ".windsurf/rules", ends: /\.md$/i },
];
/** One file for everything, from before there were folders of them. */
const SINGLE = [".cursorrules", ".windsurfrules", ".clinerules"];

const slash = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

export function toRule(path: string, text: string): FileRule | null {
  const { meta, body } = parseFrontmatter(text);
  if (!body) return null;
  // Commas inside braces belong to the pattern: "**/*.{ts,tsx},docs/**".
  const cut = (v: string) => v.split(/,(?![^{]*\})/).map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
  const raw = [meta.globs, meta.applyTo, meta.paths].filter((v) => v !== undefined);
  const globs = raw.flatMap((v) => (Array.isArray(v) ? list(v) : cut(v)));
  const everything = globs.some((g) => g === "**" || g === "*" || g === "**/*");
  const description = str(meta.description);
  const trigger = str(meta.trigger);
  const cursor = path.startsWith(".cursor/");
  // Cursor leaves a rule without any of the three to be named by the user.
  const always = flag(meta.alwaysApply) || trigger === "always_on" || everything || (!globs.length && !description && !cursor && trigger !== "manual") || (path.startsWith(".claude/") && !globs.length);
  if (!always && !globs.length && !description) return null;
  return { path, body, globs: everything ? [] : globs, always, description };
}

export function appliesTo(rule: FileRule, file: string): boolean {
  return rule.globs.some((g) => {
    const p = g.replace(/^\.?\//, "");
    try {
      return matchGlob(p.includes("/") ? p : `**/${p}`, file) || (p.endsWith("/") && file.startsWith(p));
    } catch {
      return false;
    }
  });
}

async function filesIn(dir: string, ends: RegExp, depth = 0): Promise<string[]> {
  const entries = await native.readDirAll(dir).catch(() => []);
  const out = await Promise.all(entries.map(async (e) => (e.kind === "file" ? (ends.test(e.name) ? [`${dir}/${e.name}`] : []) : depth < 3 ? filesIn(`${dir}/${e.name}`, ends, depth + 1) : [])));
  return out.flat();
}

const cache = new Map<string, { at: number; rules: Promise<FileRule[]> }>();
export const forgetFileRules = () => cache.clear();

export function loadFileRules(root: string | null): Promise<FileRule[]> {
  if (!root) return Promise.resolve([]);
  const r = slash(root);
  const had = cache.get(r);
  if (had && Date.now() - had.at < 30_000) return had.rules;
  const rules = (async () => {
    const paths = [...(await Promise.all(PLACES.map((p) => filesIn(`${r}/${p.dir}`, p.ends)))).flat(), ...SINGLE.map((n) => `${r}/${n}`)];
    const read = await Promise.all(
      paths.map(async (path) => {
        const f = await native.readFile(path).catch(() => null);
        return f?.kind === "text" ? toRule(path.slice(r.length + 1), f.content) : null;
      }),
    );
    return read.filter((x): x is FileRule => x !== null).sort((a, b) => a.path.localeCompare(b.path));
  })();
  cache.set(r, { at: Date.now(), rules });
  return rules;
}

/** What the agent is told about the rules it hasn't been given: when to open them. */
export function rulesToOpen(rules: readonly FileRule[]): string {
  const some = rules.filter((r) => !r.always && r.description);
  return some.length ? `Read one of these files with read_file when what you are doing fits its description:\n${some.map((r) => `- ${r.path}: ${r.description.slice(0, 300)}`).join("\n")}` : "";
}
