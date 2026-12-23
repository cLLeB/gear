// Things besides files that "@" can attach: folders, the terminal, problems,
// changes, and web pages.

import { currentRepoRoot, git } from "@/modules/git-actions/gitCli";
import { type Attachment, editorProblems, lastTerminalOutput, runPanelOutput, tail, uncommittedDiff } from "./attachSources";
import type { ServerResource } from "../mcp/manager";
import { proxyFetch } from "./proxyFetch";
import { htmlToText } from "../tools/web";

export interface Mention {
  id: string;
  label: string;
  detail: string;
  icon: "terminal" | "run" | "problems" | "changes" | "branch" | "folder" | "web" | "server" | "symbol" | "docs" | "chat" | "commit";
  /** Words that find it, besides the label. */
  keywords?: string;
  /** Shown when there is nothing to attach. */
  empty: string;
  /** "none": it did something else, and there is nothing to attach. */
  get: () => Attachment | null | "none" | Promise<Attachment | null | "none">;
}

const CONTEXT: Mention[] = [
  { id: "terminal", label: "terminal", detail: "Last command and its output", icon: "terminal", keywords: "output shell command", empty: "No finished terminal command to attach yet", get: lastTerminalOutput },
  { id: "problems", label: "problems", detail: "Errors and warnings in the open file", icon: "problems", keywords: "errors warnings diagnostics lint", empty: "No problems in the open file", get: editorProblems },
  { id: "changes", label: "changes", detail: "Uncommitted changes as a diff", icon: "changes", keywords: "diff git uncommitted staged", empty: "No uncommitted changes, or not a git repository", get: uncommittedDiff },
  { id: "branch", label: "branch", detail: "Everything this branch changes", icon: "branch", keywords: "diff git pull request pr main", empty: "This branch has no changes against the main branch", get: branchDiff },
  { id: "run", label: "run", detail: "Run panel output", icon: "run", keywords: "output program", empty: "Nothing has run in the Run panel yet", get: runPanelOutput },
];

/** Where this branch left the main branch. */
export async function branchBase(root: string): Promise<{ name: string; commit: string } | null> {
  const head = await git(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], 10);
  const candidates = [head.ok ? head.stdout.trim() : "", "origin/main", "origin/master", "main", "master"].filter(Boolean);
  for (const base of candidates) {
    const at = await git(root, ["merge-base", base, "HEAD"], 10);
    if (at.ok) return { name: base.replace(/^origin\//, ""), commit: at.stdout.trim() };
  }
  return null;
}

/** The diff between this branch and where it left the main branch. */
export async function branchDiff(): Promise<Attachment | null> {
  const root = await currentRepoRoot();
  const base = root && (await branchBase(root));
  if (!base) return null;
  const d = await git(root, ["diff", base.commit, "--no-color"], 30);
  const text = d.stdout.trim();
  return d.ok && text ? { name: `branch diff vs ${base.name}`, text: tail(text, 80_000) } : null;
}

/** The folders of a workspace, from its file list, shallow ones first. */
export function foldersOf(files: readonly string[]): string[] {
  const out = new Set<string>();
  for (const f of files) for (let i = f.indexOf("/"); i > 0; i = f.indexOf("/", i + 1)) out.add(f.slice(0, i));
  return [...out].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
}

const MAX_LISTED = 400;

export function folderMention(folder: string, files: readonly string[]): Mention {
  const inside = files.filter((f) => f.startsWith(`${folder}/`));
  return {
    id: `folder:${folder}`,
    label: `${folder.split("/").pop()}/`,
    detail: `${folder.includes("/") ? `${folder.slice(0, folder.lastIndexOf("/"))} · ` : ""}${inside.length} file${inside.length === 1 ? "" : "s"}`,
    icon: "folder",
    empty: "That folder has no files",
    get: () => ({ name: `${folder}/`, text: `Files in ${folder}/ (read the ones you need):\n${inside.slice(0, MAX_LISTED).join("\n")}${inside.length > MAX_LISTED ? `\n… and ${inside.length - MAX_LISTED} more` : ""}` }),
  };
}

export function webMention(raw: string): Mention | null {
  if (!/^https?:\/\/[^\s/]+\.[^\s]+/i.test(raw)) return null;
  return {
    id: `web:${raw}`,
    label: raw.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60),
    detail: "Read this page",
    icon: "web",
    empty: "That page has no readable text",
    get: async () => {
      const res = await proxyFetch(raw, { headers: { accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.5" } });
      if (!res.ok) throw new Error(`The page answered HTTP ${res.status}`);
      const type = res.headers.get("content-type") ?? "";
      if (/^(image|audio|video)\/|application\/(pdf|zip|octet-stream)/.test(type)) throw new Error("That isn't a text page");
      const body = await res.text();
      const { title, text } = /html/.test(type) ? htmlToText(body, raw) : { title: "", text: body };
      return text.trim() ? { name: title || new URL(raw).host, text: `${raw}\n\n${text.slice(0, 60_000)}` } : null;
    },
  };
}

/** Something an MCP server offers to read. */
export function resourceMention(r: ServerResource): Mention {
  const label = r.title ?? r.name;
  return { id: `mcp:${r.server}:${r.uri}`, label, detail: `${r.server} · ${r.uri}`, icon: "server", empty: "The server returned nothing", get: async () => {
    const text = await (await import("../mcp/manager")).resourceText(r.server, r.uri);
    return text.trim() ? { name: label, text: `${r.uri}\n\n${tail(text, 60_000)}` } : null;
  } };
}

/** What "@query" offers above the matching files. */
export function matchMentions(query: string, files: readonly string[]): Mention[] {
  const web = webMention(query);
  if (web) return [web];
  const q = query.toLowerCase();
  const context = CONTEXT.filter((m) => !q || m.label.startsWith(q) || (q.length > 2 && m.keywords?.split(" ").some((k) => k.startsWith(q))));
  if (!q) return context;
  const wanted = q.replace(/\/$/, "");
  const folders = foldersOf(files).filter((f) => (wanted.includes("/") ? f.toLowerCase().includes(wanted) : f.slice(f.lastIndexOf("/") + 1).toLowerCase().includes(wanted)));
  return [...context, ...folders.slice(0, 4).map((f) => folderMention(f, files))];
}
