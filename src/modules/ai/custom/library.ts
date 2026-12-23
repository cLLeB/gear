// The user's own skills, slash commands and subagents, from the files other
// agents already use: .claude/, .agents/ and .gear/ in the project and in the
// home folder. Project files win over personal ones with the same name.

import { homeDir } from "@tauri-apps/api/path";
import { create } from "zustand";
import { native } from "../lib/native";
import { BUILTIN_COMMANDS } from "./builtin";
import { flag, list, parseFrontmatter, str } from "./frontmatter";

export interface CustomCommand {
  name: string;
  description: string;
  hint?: string;
  body: string;
  /** Skills come with a folder of files; plain commands don't. */
  kind: "skill" | "command";
  dir?: string;
  path: string;
  /** Offered to the model, which may use it on its own. */
  forModel: boolean;
  forUser: boolean;
}

export interface CustomAgent {
  name: string;
  description: string;
  prompt: string;
  tools: string[];
  model?: string;
  path: string;
}

interface Library {
  root: string | null;
  loadedAt: number;
  commands: CustomCommand[];
  agents: CustomAgent[];
  /** Ways of answering: see lib/styles.ts. */
  styles: { name: string; description: string; prompt: string; path: string }[];
}

export const useLibrary = create<Library>(() => ({ root: null, loadedAt: 0, commands: [...BUILTIN_COMMANDS], agents: [], styles: [] }));

const MAX_AGE = 10_000;
const slash = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
/** A name that can be typed after "/" and stored in a chat. */
export const commandName = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");

async function read(path: string): Promise<string | null> {
  try {
    const r = await native.readFile(path);
    return r.kind === "text" ? r.content : null;
  } catch {
    return null;
  }
}

async function entries(dir: string): Promise<{ name: string; kind: string }[]> {
  try {
    return await native.readDirAll(dir);
  } catch {
    return [];
  }
}

export function toSkill(dir: string, text: string): CustomCommand | null {
  const { meta, body } = parseFrontmatter(text);
  const name = commandName(str(meta.name) || dir.split("/").pop() || "");
  if (!name || !body) return null;
  const description = str(meta.description) || body.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.trim() || name;
  return { name, description, hint: str(meta["argument-hint"]) || undefined, body, kind: "skill", dir, path: `${dir}/SKILL.md`, forModel: !flag(meta["disable-model-invocation"]), forUser: str(meta["user-invocable"]).toLowerCase() !== "false" };
}

export function toCommand(path: string, text: string): CustomCommand | null {
  const { meta, body } = parseFrontmatter(text);
  const name = commandName((path.split("/").pop() ?? "").replace(/\.md$/i, ""));
  if (!name || !body) return null;
  return { name, description: str(meta.description) || body.split("\n")[0].replace(/^#+\s*/, "").slice(0, 120), hint: str(meta["argument-hint"]) || undefined, body, kind: "command", path, forModel: false, forUser: true };
}

export function toAgent(path: string, text: string): CustomAgent | null {
  const { meta, body } = parseFrontmatter(text);
  const name = commandName(str(meta.name) || (path.split("/").pop() ?? "").replace(/\.md$/i, ""));
  const description = str(meta.description);
  if (!name || !description || !body) return null;
  return { name, description, prompt: body, tools: list(meta.tools), model: str(meta.model) || undefined, path };
}

/** A skill folder, or a folder of them (synced and plugin skills are one level down). */
export async function skillsIn(dir: string, depth = 0): Promise<CustomCommand[]> {
  const dirs = (await entries(dir)).filter((e) => e.kind !== "file" && !e.name.startsWith("."));
  const found = await Promise.all(
    dirs.map(async (d) => {
      const at = `${dir}/${d.name}`;
      const text = await read(`${at}/SKILL.md`);
      if (text) return [toSkill(at, text)];
      return depth < 1 ? skillsIn(at, depth + 1) : [];
    }),
  );
  return found.flat().filter((s): s is CustomCommand => s !== null);
}

export async function markdownIn(dir: string, depth = 0): Promise<{ path: string; text: string }[]> {
  const out = await Promise.all(
    (await entries(dir)).map(async (e) => {
      const path = `${dir}/${e.name}`;
      if (e.kind !== "file") return depth < 2 ? markdownIn(path, depth + 1) : [];
      if (!/\.md$/i.test(e.name)) return [];
      const text = await read(path);
      return text ? [{ path, text }] : [];
    }),
  );
  return out.flat();
}

let loading: Promise<Library> | null = null;

/** Loads the files, at most every few seconds per workspace. */
export function loadLibrary(root: string | null, force = false): Promise<Library> {
  const now = useLibrary.getState();
  if (!force && now.root === root && Date.now() - now.loadedAt < MAX_AGE) return Promise.resolve(now);
  loading ??= (async () => {
    const home = slash(await homeDir().catch(() => ""));
    const commands = new Map<string, CustomCommand>(BUILTIN_COMMANDS.map((c) => [c.name, c]));
    const agents = new Map<string, CustomAgent>();
    const styles = new Map<string, Library["styles"][number]>();
    // Personal first, so the project's files replace them.
    for (const base of [home, root ? slash(root) : ""].filter(Boolean)) {
      const [skills, cmds, subs, ways] = await Promise.all([
        Promise.all([".claude", ".agents", ".gear"].map((d) => skillsIn(`${base}/${d}/skills`))),
        Promise.all([".claude", ".gear"].map((d) => markdownIn(`${base}/${d}/commands`))),
        Promise.all([".claude", ".gear"].map((d) => markdownIn(`${base}/${d}/agents`))),
        Promise.all([".claude", ".gear"].map((d) => markdownIn(`${base}/${d}/output-styles`))),
      ]);
      for (const f of cmds.flat()) {
        const c = toCommand(f.path, f.text);
        if (c) commands.set(c.name, c);
      }
      for (const s of skills.flat()) commands.set(s.name, s);
      for (const f of subs.flat()) {
        const a = toAgent(f.path, f.text);
        if (a) agents.set(a.name, a);
      }
      for (const f of ways.flat()) {
        const { meta, body } = parseFrontmatter(f.text);
        const name = str(meta.name) || (f.path.split("/").pop() ?? "").replace(/\.md$/i, "");
        if (name && body) styles.set(name, { name, description: str(meta.description), prompt: body, path: f.path });
      }
    }
    const lib: Library = { root, loadedAt: Date.now(), commands: [...commands.values()].sort((a, b) => a.name.localeCompare(b.name)), agents: [...agents.values()].sort((a, b) => a.name.localeCompare(b.name)), styles: [...styles.values()] };
    useLibrary.setState(lib);
    return lib;
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/** Fills $ARGUMENTS and $1…$9; arguments with no placeholder go at the end. */
export function expandArguments(body: string, args: string): string {
  const words = args.match(/"[^"]*"|'[^']*'|\S+/g)?.map((w) => w.replace(/^(["'])(.*)\1$/, "$2")) ?? [];
  let used = false;
  const out = body
    .replace(/\$ARGUMENTS\[(\d)\]/g, (_m, n: string) => ((used = true), words[Number(n)] ?? ""))
    .replace(/\$ARGUMENTS\b/g, () => ((used = true), args))
    // Without arguments, $1 is more likely part of a shell snippet: leave it.
    .replace(/\$([1-9])\b/g, (m, n: string) => (words.length ? ((used = true), words[Number(n) - 1] ?? "") : m));
  return used || !args ? out : `${out}\n\nARGUMENTS: ${args}`;
}

/** What is sent when the user runs one: the instructions as an attachment, then their words. */
export function customPrompt(c: CustomCommand, args: string): string {
  const where = c.dir ? `Files of this skill are in ${c.dir}\n\n` : "";
  return `<snippet name="${c.name}">\n${where}${expandArguments(c.body, args)}\n</snippet>\n\n${args || `Follow the ${c.name} instructions.`}`;
}

/** The skills the model may pick by itself, for the system prompt. */
export function skillsPrompt(commands: readonly CustomCommand[]): string {
  const usable = commands.filter((c) => c.kind === "skill" && c.forModel).slice(0, 80);
  if (!usable.length) return "";
  return `\n\n## SKILLS\nInstructions the user keeps for particular tasks. When one fits the request, call use_skill with its name before starting, then follow it.\n${usable.map((s) => `- ${s.name}: ${s.description.replace(/\s+/g, " ").slice(0, 280)}`).join("\n")}`;
}
