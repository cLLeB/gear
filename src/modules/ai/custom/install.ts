// Skills, commands, agents and answer styles from a GitHub repository: it is
// downloaded, the user picks what to take and can read it first, and only
// Markdown and the skills' own folders are copied. Nothing in it is run.

import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { toast } from "sonner";
import { quoteShellArg } from "@/lib/shellQuote";
import { openTextViewer } from "@/modules/compare/CompareDialog";
import { inputBox, quickPick } from "@/modules/quick-pick";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { native } from "../lib/native";
import { originRoot } from "../lib/sessionPlace";
import { useChatStore } from "../store/chatStore";
import { commandName, loadLibrary, markdownIn, skillsIn, toAgent, toCommand } from "./library";
import { parseFrontmatter, str } from "./frontmatter";

export interface Source {
  repo: string;
  /** A branch or tag. */
  ref?: string;
  /** A folder in the repository. */
  path?: string;
}

/** "owner/repo", "owner/repo/folder", or an address on GitHub. */
export function parseSource(text: string): Source | null {
  const t = text.trim().replace(/^git@github\.com:/, "https://github.com/").replace(/[?#].*$/, "").replace(/\/+$/, "");
  const m = /^(?:https?:\/\/(?:www\.)?github\.com\/)?([\w-][\w.-]*)\/([\w.-]+?)(?:\.git)?(?:\/(.+))?$/.exec(t);
  if (!m || m[1].includes("..") || m[2] === "..") return null;
  const repo = `${m[1]}/${m[2]}`;
  if (!m[3]) return { repo };
  const tree = /^(?:tree|blob)\/([^/]+)(?:\/(.+))?$/.exec(m[3]);
  const path = (tree ? tree[2] : m[3])?.replace(/\/SKILL\.md$/i, "");
  const ref = tree?.[1];
  if ((path && !/^[\w./ -]+$/.test(path)) || path?.split("/").includes("..") || (ref && !/^[\w][\w.-]*$/.test(ref))) return null;
  return { repo, ...(ref ? { ref } : {}), ...(path ? { path } : {}) };
}

type Kind = "skill" | "command" | "agent" | "style";
export interface Piece {
  kind: Kind;
  name: string;
  description: string;
  /** The skill's folder, or the file. */
  from: string;
  /** Where its text is. */
  file: string;
}
const FOLDER: Record<Kind, string> = { skill: "skills", command: "commands", agent: "agents", style: "output-styles" };

/** Everything usable at a folder: its own, those of .claude, and those of the plugins in it. */
export async function piecesIn(base: string): Promise<Piece[]> {
  const names = (await native.readDirAll(base).catch(() => [])).filter((e) => e.kind !== "file").map((e) => e.name);
  const plugins = names.includes("plugins") ? (await native.readDirAll(`${base}/plugins`).catch(() => [])).filter((e) => e.kind !== "file").map((e) => `${base}/plugins/${e.name}`) : [];
  const spots = [base, `${base}/.claude`, ...plugins];
  const out: Piece[] = [];
  const skill = await native.readFile(`${base}/SKILL.md`).catch(() => null);
  if (skill?.kind === "text") {
    const { meta } = parseFrontmatter(skill.content);
    out.push({ kind: "skill", name: commandName(str(meta.name) || base.split("/").pop() || "skill"), description: str(meta.description), from: base, file: `${base}/SKILL.md` });
  }
  // A folder that itself holds skill folders, as when the address names "…/skills".
  const direct = await skillsIn(base, 1);
  for (const s of [...direct, ...(await Promise.all(spots.map((p) => skillsIn(`${p}/skills`)))).flat()]) out.push({ kind: "skill", name: s.name, description: s.description, from: s.dir ?? "", file: s.path });
  for (const p of spots) {
    const [cmds, agents, styles] = await Promise.all([markdownIn(`${p}/commands`), markdownIn(`${p}/agents`), markdownIn(`${p}/output-styles`)]);
    for (const f of cmds) {
      const c = toCommand(f.path, f.text);
      if (c) out.push({ kind: "command", name: c.name, description: c.description, from: f.path, file: f.path });
    }
    for (const f of agents) {
      const a = toAgent(f.path, f.text);
      if (a) out.push({ kind: "agent", name: a.name, description: a.description, from: f.path, file: f.path });
    }
    for (const f of styles) out.push({ kind: "style", name: commandName((f.path.split("/").pop() ?? "").replace(/\.md$/i, "")), description: str(parseFrontmatter(f.text).meta.description), from: f.path, file: f.path });
  }
  const seen = new Set<string>();
  return out.filter((p) => p.from && p.name && !seen.has(p.from) && seen.add(p.from));
}

const remove = (path: string) => invoke("fs_delete", { path, workspace: currentWorkspaceEnv() }).catch(() => {});

/** Copies a piece into a .gear folder; false when the user keeps what is there. */
async function take(p: Piece, gear: string): Promise<boolean> {
  const dir = `${gear}/${FOLDER[p.kind]}`;
  const target = p.kind === "skill" ? `${dir}/${p.name}` : `${dir}/${p.name}.md`;
  await native.createDir(dir).catch(() => {});
  if ((await native.readDirAll(dir).catch(() => [])).some((e) => e.name.toLowerCase() === target.split("/").pop()?.toLowerCase())) {
    const go = await quickPick([{ label: "Replace it", value: true }, { label: "Keep mine", value: false }], { title: `You already have a ${p.kind} called ${p.name}` });
    if (!go) return false;
    await remove(target);
  }
  if (p.kind !== "skill") {
    const f = await native.readFile(p.from);
    if (f.kind !== "text") throw new Error(`${p.name} isn't a text file`);
    await native.writeFile(target, f.content, "user");
    return true;
  }
  const [made] = await invoke<string[]>("fs_copy", { sources: [p.from], destDir: dir, workspace: currentWorkspaceEnv() });
  if (made.replace(/\\/g, "/").toLowerCase() !== target.toLowerCase()) await invoke("fs_rename", { from: made, to: target, workspace: currentWorkspaceEnv() });
  // A whole repository can be one skill: its history isn't part of it.
  await remove(`${target}/.git`);
  return true;
}

export async function installSkills(from = ""): Promise<void> {
  const typed =
    from.trim() ||
    (await inputBox({
      title: "Add skills, commands and agents from GitHub",
      placeholder: "owner/repo, or the address of a folder in it",
      validate: (v) => (parseSource(v) ? null : "Write owner/repo, owner/repo/folder or a github.com address"),
    }));
  if (!typed) return;
  const src = parseSource(typed);
  if (!src) return void toast.error("That isn't a GitHub repository", { description: "Write owner/repo, owner/repo/folder or a github.com address." });
  const home = (await homeDir()).replace(/\\/g, "/").replace(/\/+$/, "");
  const root = originRoot(useChatStore.getState().activeSessionId);
  const parent = `${home}/.gear/downloads`;
  const at = `${parent}/${src.repo.replace("/", "-")}-${Date.now().toString(36)}`;
  const t = toast.loading(`Getting ${src.repo}…`);
  try {
    await native.createDir(parent).catch(() => {});
    // Links in a repository would point out of it once copied.
    const cmd = `git -c core.symlinks=false clone --quiet --depth 1 --single-branch${src.ref ? ` --branch ${quoteShellArg(src.ref)}` : ""} ${quoteShellArg(`https://github.com/${src.repo}.git`)} ${quoteShellArg(at)}`;
    const r = await native.runCommand(cmd, parent, 120);
    if (r.exit_code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").slice(-2).join(" ") || "git clone failed");
    const pieces = await piecesIn(src.path ? `${at}/${src.path}` : at);
    toast.dismiss(t);
    if (!pieces.length) return void toast.info(`Nothing to add in ${src.repo}${src.path ? `/${src.path}` : ""}`, { description: "Looked for skills (SKILL.md), commands, agents and output styles." });
    const chosen = new Set<Piece>(pieces.length === 1 ? pieces : []);
    for (;;) {
      const picked = await quickPick<Piece | "all" | "go">(
        [
          ...(chosen.size ? [{ label: `Add ${chosen.size === 1 ? [...chosen][0].name : `these ${chosen.size}`}…`, value: "go" as const, group: "Next" }] : []),
          ...(chosen.size < pieces.length && pieces.length > 1 ? [{ label: `Choose all ${pieces.length}`, value: "all" as const, group: "Next" }] : []),
          ...pieces.map((p) => ({ label: `${chosen.has(p) ? "✓ " : ""}${p.name}`, description: p.kind, detail: p.description.slice(0, 160), value: p, group: "In the repository" })),
        ],
        { title: `${src.repo}: what to add` },
      );
      if (!picked) return;
      if (picked === "all") for (const p of pieces) chosen.add(p);
      else if (picked !== "go") {
        if (!chosen.delete(picked)) chosen.add(picked);
      } else {
        const where = await quickPick<string>(
          [
            { label: "For every project", description: "~/.gear", value: `${home}/.gear` },
            ...(root ? [{ label: "For this project", description: ".gear in the project, to share with the team", value: `${root.replace(/\\/g, "/").replace(/\/+$/, "")}/.gear` }] : []),
            { label: "Read them first", description: "They tell the AI what to do, so know who wrote them", value: "read" },
          ],
          { title: `Add ${[...chosen].map((p) => p.name).join(", ").slice(0, 80)}` },
        );
        if (!where) continue;
        if (where === "read") {
          const texts = await Promise.all([...chosen].map(async (p) => {
            const f = await native.readFile(p.file).catch(() => null);
            const files = p.kind === "skill" ? (await native.glob({ pattern: "**/*", root: p.from, maxResults: 100 }).catch(() => ({ hits: [] as { rel: string }[] }))).hits.map((h) => h.rel).filter((h) => !/^\.git\//.test(h)) : [];
            return `# ${p.kind}: ${p.name}\n${files.length > 1 ? `\nFiles: ${files.join(", ")}\n` : ""}\n${f?.kind === "text" ? f.content : ""}`;
          }));
          openTextViewer(`From ${src.repo}`, texts.join("\n\n---\n\n"), "skills.md");
          return void toast.info("Run it again to add them", { action: { label: "Add…", onClick: () => void installSkills(typed) }, duration: 60_000 });
        }
        let added = 0;
        for (const p of chosen) if (await take(p, where)) added++;
        await loadLibrary(root, true);
        if (added) toast.success(`Added ${added === 1 ? [...chosen][0].name : added}`, { description: `From ${src.repo}. Type / in the chat to use ${added === 1 ? "it" : "them"}.` });
        return;
      }
    }
  } catch (e) {
    toast.error(`Couldn't add from ${src.repo}`, { id: t, description: e instanceof Error ? e.message : String(e) });
  } finally {
    await remove(at);
  }
}
