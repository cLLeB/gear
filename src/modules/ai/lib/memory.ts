// What the agent remembers between chats: short notes in the instruction
// files every agent reads, so they are plain text the user can edit.

import { homeDir } from "@tauri-apps/api/path";
import { native } from "./native";
import { forgetCachedRules } from "./transport";

export type MemoryScope = "me" | "project";
const HEADING = "## Remembered";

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
  return `${(await homeDir()).replace(/\\/g, "/").replace(/\/+$/, "")}/.gear/AGENTS.md`;
}

export async function remember(note: string, scope: MemoryScope, root: string | null): Promise<{ path: string; added: boolean }> {
  const path = await memoryFile(scope, root);
  if (!path) throw new Error("no folder is open");
  const r = await native.readFile(path).catch(() => null);
  if (r && r.kind !== "text") throw new Error(`${path} can't be edited`);
  const next = addNote(r?.content ?? "", note);
  if (next === null) return { path, added: false };
  if (!r && scope === "me") await native.createDir(path.replace(/\/[^/]+$/, "")).catch(() => {});
  await native.writeFile(path, next);
  forgetCachedRules();
  return { path, added: true };
}
