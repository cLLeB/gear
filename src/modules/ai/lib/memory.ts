// What the agent remembers between chats: short notes in the instruction
// files every agent reads, so they are plain text the user can edit.

import { homeDir } from "@tauri-apps/api/path";
import { originOf } from "./isolated";
import { native } from "./native";
import { forgetCachedRules } from "./transport";

export type MemoryScope = "me" | "project" | "notes";
const HEADING = "## Remembered";
const AUTO_KEY = "gear.ai.autoNotes";
/** Notes the agent keeps for itself about a project, unasked. */
export const autoNotes = () => {
  try {
    return localStorage.getItem(AUTO_KEY) !== "off";
  } catch {
    return true;
  }
};
export const setAutoNotes = (on: boolean) => localStorage.setItem(AUTO_KEY, on ? "on" : "off");
/** Older ones go first: what matters is used, and written again if it's missed. */
const MOST_NOTES = 120;

/** Adds a note under the "Remembered" heading; null when it is already there. */
export function addNote(existing: string, note: string): string | null {
  const line = `- ${note.replace(/\s+/g, " ").trim()}`;
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const lines = existing.split(/\r?\n/);
  if (lines.some((l) => l.trim().toLowerCase() === line.toLowerCase())) return null;
  const at = lines.findIndex((l) => l.trim() === HEADING);
  if (at < 0) {
    const head = existing.trimEnd();
    return `${head ? `${head}${eol}${eol}` : ""}${HEADING}${eol}${eol}${line}${eol}`;
  }
  // After the section's last note, before the next heading.
  let end = at + 1;
  for (let i = at + 1; i < lines.length && !/^#{1,2} /.test(lines[i]); i++) if (lines[i].trim()) end = i + 1;
  if (end === at + 1) lines.splice(end, 0, "", line);
  else lines.splice(end, 0, line);
  return lines.join(eol);
}

export async function memoryFile(scope: MemoryScope, root: string | null): Promise<string | null> {
  if (scope === "project") return root ? `${root.replace(/\\/g, "/").replace(/\/+$/, "")}/AGENTS.md` : null;
  if (scope === "notes") return root ? notesFile(await homeDir(), root) : null;
  return `${(await homeDir()).replace(/\\/g, "/").replace(/\/+$/, "")}/.gear/AGENTS.md`;
}

/** Outside the project, so it isn't shared by accident. */
export function notesFile(home: string, root: string): string {
  const at = (originOf(root) ?? root).replace(/\\/g, "/").replace(/\/+$/, "");
  let h = 5381;
  for (const c of at.toLowerCase()) h = ((h << 5) + h + c.charCodeAt(0)) | 0;
  return `${home.replace(/\\/g, "/").replace(/\/+$/, "")}/.gear/memory/${at.split("/").pop()?.replace(/[^\w.-]+/g, "-") || "project"}-${(h >>> 0).toString(36)}.md`;
}

/** The text without the notes `gone` means. */
export function withoutNote(existing: string, gone: string): string {
  const want = gone.replace(/\s+/g, " ").trim().toLowerCase();
  if (want.length < 4) return existing;
  return existing.split(/\r?\n/).filter((l) => !(l.startsWith("- ") && l.toLowerCase().includes(want))).join(existing.includes("\r\n") ? "\r\n" : "\n");
}

const newest = (text: string) => {
  const lines = text.split("\n");
  let over = lines.filter((l) => l.startsWith("- ")).length - MOST_NOTES;
  return over <= 0 ? text : lines.filter((l) => !(l.startsWith("- ") && over-- > 0)).join("\n");
};

export async function remember(note: string, scope: MemoryScope, root: string | null, instead?: string): Promise<{ path: string; added: boolean }> {
  const path = await memoryFile(scope, root);
  if (!path) throw new Error("no folder is open");
  const r = await native.readFile(path).catch(() => null);
  if (r && r.kind !== "text") throw new Error(`${path} can't be edited`);
  const before = r?.content ?? (scope === "notes" ? `# What the AI has learned about ${(originOf(root) ?? root ?? "").replace(/\\/g, "/")}\n\nIt adds to this by itself. Change or delete anything.\n` : "");
  const kept = instead ? withoutNote(before, instead) : before;
  const added = addNote(kept, note);
  const next = added === null ? (kept === before ? null : kept) : scope === "notes" ? newest(added) : added;
  if (next === null) return { path, added: false };
  if (!r && scope !== "project") await native.createDir(path.replace(/\/[^/]+$/, "")).catch(() => {});
  await native.writeFile(path, next);
  forgetCachedRules();
  return { path, added: true };
}
