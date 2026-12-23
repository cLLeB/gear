// "@" things that take a look-up: names in the code, saved documentation,
// earlier chats and commits.

import { currentRepoRoot, git } from "@/modules/git-actions/gitCli";
import { parseSymbol } from "@/modules/workspace/symbols";
import { useAcpStore } from "../acp/store";
import { engineLabel } from "../acp/EngineSwitcher";
import { type ChatEntry, listChats, toMarkdown, turnsOfItems, turnsOfMessages } from "../library/chats";
import { useDocs } from "../search/docs";
import { getOrCreateChat, useChatStore } from "../store/chatStore";
import { tail } from "./attachSources";
import type { Mention } from "./mentions";
import { native } from "./native";
import { loadMessages } from "./sessions";

const MAX_LINES = 250;

/** The declaration that begins on line `at` (0-based), to where its block ends. */
export function blockAt(text: string, at: number): { text: string; to: number } {
  const lines = text.split(/\r?\n/);
  const indent = (l: string) => /^\s*/.exec(l)![0].length;
  const own = indent(lines[at] ?? "");
  let end = at + 1;
  // Its body is indented deeper; what closes it is not.
  while (end < lines.length && end - at < MAX_LINES) {
    const l = lines[end];
    if (l.trim() && indent(l) <= own) {
      if (/^\s*[)\]}>]/.test(l) || (/^\s*\{/.test(l) && end === at + 1)) {
        end++;
        // "): string {" opens another block.
        if (/[{([:]\s*$/.test(l)) continue;
      }
      break;
    }
    end++;
  }
  while (end > at + 1 && !lines[end - 1].trim()) end--;
  return { text: lines.slice(at, end).join("\n"), to: end };
}

async function symbols(q: string, root: string): Promise<Mention[]> {
  if (!/^[A-Za-z_$][\w$]*$/.test(q) || q.length < 2) return [];
  const words = "function\\*?|class|interface|type|enum|struct|trait|mod|fn|def|func|module|protocol|object|record|namespace|const|let|var";
  const r = await native.grep({ pattern: `\\b(${words})\\s+(\\([^)]*\\)\\s*)?\\w*${q.replace(/\$/g, "\\$")}`, root, caseInsensitive: true, maxResults: 300 }).catch(() => null);
  const low = q.toLowerCase();
  const rank = (n: string) => (n.toLowerCase() === low ? 0 : n.toLowerCase().startsWith(low) ? 1 : 2);
  return (r?.hits ?? [])
    .flatMap((h) => {
      const s = parseSymbol(h.text) ?? (/^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)/.exec(h.text) ? { name: /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)/.exec(h.text)![1], kind: "constant" } : null);
      return s?.name.toLowerCase().includes(low) ? [{ ...s, h }] : [];
    })
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.length - b.name.length)
    .slice(0, 6)
    .map(({ name, kind, h }): Mention => ({
      id: `symbol:${h.rel}:${h.line}`,
      label: name,
      detail: `${kind} · ${h.rel}:${h.line}`,
      icon: "symbol",
      empty: "That is no longer there",
      get: async () => {
        const f = await native.readFile(h.path);
        if (f.kind !== "text") return null;
        const b = blockAt(f.content, h.line - 1);
        return { name, text: `${h.rel}, lines ${h.line}-${h.line - 1 + b.text.split("\n").length}\n\n${tail(b.text, 30_000)}` };
      },
    }));
}

function docs(q: string): Mention[] {
  const low = q.toLowerCase();
  const all = "docs".startsWith(low) || "documentation".startsWith(low);
  const found = useDocs
    .getState()
    .sets.filter((d) => all || (low.length > 1 && d.name.toLowerCase().replace(/\s+/g, "").includes(low)))
    .slice(0, 8)
    .map((d): Mention => ({
      id: `docs:${d.name}`,
      label: d.name,
      detail: `Documentation · ${d.pages} pages`,
      icon: "docs",
      empty: "",
      get: () => ({ name: `${d.name} docs`, text: `Base your answer on the documentation "${d.name}" (${d.url}), which is saved here. Search it with search_docs({ docs: ${JSON.stringify(d.name)}, query: … }) before you answer. Without that tool, read the site.` }),
    }));
  if (low.length > 1 && all) found.push({ id: "docs:new", label: "Add documentation…", detail: "from its address", icon: "docs", empty: "", get: () => {
    void import("../search/actions").then((m) => m.newDocs());
    return "none" as const;
  } });
  return found;
}

async function turnsOf(c: ChatEntry) {
  if (c.kind === "agent") return turnsOfItems(useAcpStore.getState().history.find((h) => h.id === c.id)?.items ?? []);
  // An open one may be ahead of what is saved.
  const open = getOrCreateChat(c.id, true).messages;
  return turnsOfMessages(open.length ? open : ((await loadMessages(c.id)) ?? []));
}

function chats(q: string): Mention[] {
  const low = q.toLowerCase();
  const all = "chats".startsWith(low) || "past".startsWith(low);
  if (low.length < 3) return [];
  const { sessions, activeSessionId } = useChatStore.getState();
  const acp = useAcpStore.getState();
  return listChats(sessions, acp.history, engineLabel)
    .filter((c) => c.id !== activeSessionId && (all || c.title.toLowerCase().includes(low)))
    .slice(0, all ? 12 : 4)
    .map((c) => ({
      id: `chat:${c.key}`,
      label: c.title,
      detail: `Chat with ${c.engine} · ${new Date(c.updatedAt).toLocaleDateString()}`,
      icon: "chat",
      empty: "That chat is empty",
      get: async () => {
        const turns = await turnsOf(c);
        return turns.length ? { name: `chat: ${c.title.slice(0, 40)}`, text: tail(toMarkdown(c.title, turns, c.engine), 60_000) } : null;
      },
    }));
}

async function commits(q: string): Promise<Mention[]> {
  const low = q.toLowerCase();
  const all = low.length > 2 && ("commits".startsWith(low) || "history".startsWith(low));
  if (low.length < 3) return [];
  const root = await currentRepoRoot();
  if (!root) return [];
  const args = ["log", "--format=%h%x09%ar%x09%s", "-n"];
  const hash = /^[0-9a-f]{5,40}$/i.test(q) ? await git(root, [...args, "1", q, "--"], 10) : null;
  const r = hash?.ok ? hash : await git(root, all ? [...args, "12"] : [...args, "4", "-i", "-F", `--grep=${q}`], 10);
  if (!r.ok) return [];
  return r.stdout
    .split("\n")
    .map((l) => l.split("\t"))
    .filter((l) => l.length >= 3)
    .map(([id, when, ...subject]) => ({
      id: `commit:${id}`,
      label: subject.join("\t"),
      detail: `${id} · ${when}`,
      icon: "commit",
      empty: "That commit is gone",
      get: async () => {
        const d = await git(root, ["show", "--stat", "--patch", "--no-color", id, "--"], 30);
        const text = d.stdout.trim();
        // The message and the list of files are at the start.
        return d.ok && text ? { name: `commit ${id}`, text: text.length > 60_000 ? `${tail(text.slice(0, 60_000), 60_000)}\n… (cut; see the rest with git show ${id})` : tail(text, 60_000) } : null;
      },
    }));
}

/** What "@query" finds besides files and folders. `onFound` gets what is there already, while git still looks. */
export async function findMentions(query: string, root: string | null, onFound?: (found: Mention[]) => void): Promise<Mention[]> {
  if (!query || /[/:\\.]/.test(query)) return [];
  let s: Mention[] = [];
  let c: Mention[] = [];
  const all = () => [...docs(query), ...s, ...chats(query), ...c];
  onFound?.(all());
  await Promise.all([
    root && symbols(query, root).then((r) => ((s = r), onFound?.(all()))),
    commits(query).then((r) => ((c = r), onFound?.(all())), () => {}),
  ]);
  return all();
}
