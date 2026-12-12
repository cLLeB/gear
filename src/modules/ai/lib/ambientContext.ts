/**
 * What the user is looking at, sent along with a message so "fix this" and
 * "what does this do" need no copying: the open file's path and, when there is
 * one, the selected lines. Agents read the file themselves, so the whole file
 * is never pasted — just a pointer, and the selection's text.
 */

export type Ambient = {
  path: string;
  selection?: { startLine: number; endLine: number; text: string } | null;
};

const MAX_SELECTION = 4000;

/** The path as the user sees it in the workspace (relative when inside it). */
export function displayPath(path: string, workspaceRoot: string | null): string {
  const p = path.replace(/\\/g, "/");
  const root = workspaceRoot?.replace(/\\/g, "/").replace(/\/+$/, "");
  return root && p.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? p.slice(root.length + 1) : p;
}

/** The note that goes ahead of the message, or "" when there is no ambient context. */
export function ambientNote(a: Ambient | null, workspaceRoot: string | null): string {
  if (!a) return "";
  const where = displayPath(a.path, workspaceRoot);
  const sel = a.selection;
  if (!sel || !sel.text.trim()) return `(I have ${where} open in the editor.)`;
  const range = sel.startLine === sel.endLine ? `line ${sel.startLine}` : `lines ${sel.startLine}-${sel.endLine}`;
  const text = sel.text.length > MAX_SELECTION ? `${sel.text.slice(0, MAX_SELECTION)}\n…` : sel.text;
  const fence = text.includes("```") ? "~~~~" : "```";
  return `(I have ${where} open, with ${range} selected:)\n${fence}\n${text}\n${fence}`;
}

/** The chip's label: the file name, plus the selected range. */
export function ambientLabel(a: Ambient): string {
  const name = a.path.replace(/\\/g, "/").split("/").pop() ?? a.path;
  const sel = a.selection;
  if (!sel || !sel.text.trim()) return name;
  return sel.startLine === sel.endLine ? `${name}:${sel.startLine}` : `${name}:${sel.startLine}-${sel.endLine}`;
}
