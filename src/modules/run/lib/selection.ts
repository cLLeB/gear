/**
 * Running just the selected lines. The code travels base64-encoded inside a
 * `python -c` / `node -e` one-liner, so no shell ever sees its quotes or
 * dollar signs and no temp file lands in the project.
 */

const CELL_MARKER = /^\s*(#|\/\/)\s*%%/;

/**
 * The `# %%` cell (VS Code / Jupytext / Spyder style; `// %%` in JS) around
 * 1-based `line`, as the 1-based lines between its marker and the next one.
 * Null when the file has no cell markers.
 */
export function cellAt(lines: string[], line: number): { startLine: number; endLine: number } | null {
  if (!lines.some((l) => CELL_MARKER.test(l))) return null;
  // The marker at or above the cursor opens the cell; above the first marker it starts at line 1.
  let marker = 0;
  for (let i = Math.min(line, lines.length); i >= 1; i--) {
    if (CELL_MARKER.test(lines[i - 1])) {
      marker = i;
      break;
    }
  }
  const from = marker + 1;
  let next = lines.length + 1;
  for (let i = from; i <= lines.length; i++) {
    if (CELL_MARKER.test(lines[i - 1])) {
      next = i;
      break;
    }
  }
  return from <= next - 1 ? { startLine: from, endLine: next - 1 } : null;
}

/** Remove the indentation every non-blank line shares (a block from inside a function). */
export function dedent(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let common: string | null = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    const indent = /^[ \t]*/.exec(line)![0];
    if (common === null || !indent.startsWith(common)) {
      let i = 0;
      const base: string = common ?? indent;
      while (i < base.length && i < indent.length && base[i] === indent[i]) i++;
      common = base.slice(0, i);
    }
  }
  const cut = common?.length ?? 0;
  return lines.map((l) => (l.trim() ? l.slice(cut) : "")).join("\n");
}

export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export type SelectionLanguage = "python" | "node";

/** Which runner can take a selection, by the file's run config id. */
export function selectionLanguage(configId: string): SelectionLanguage | null {
  if (configId === "python") return "python";
  if (configId === "node") return "node";
  return null;
}

/**
 * The one-liner. Python compiles the code under the real file name, padded
 * so line numbers match the file: a traceback points at the line in the
 * editor. `program` is the interpreter as the file's own run would invoke it.
 */
export function selectionCommand(lang: SelectionLanguage, program: string, code: string, filePath: string, startLine: number): string {
  const body = dedent(code);
  if (lang === "python") {
    const padded = "\n".repeat(Math.max(0, startLine - 1)) + body;
    const file = toBase64(filePath);
    return `${program} -c "import base64 as b;exec(compile(b.b64decode('${toBase64(padded)}').decode(),b.b64decode('${file}').decode(),'exec'))"`;
  }
  return `${program} -e "eval(Buffer.from('${toBase64(body)}','base64').toString())"`;
}

/**
 * The interpreter part of a file's run command: everything before the file
 * argument. Null when the command doesn't end by running that file.
 */
export function programOf(command: string, fileToken: string): string | null {
  const at = command.lastIndexOf(` ${fileToken}`);
  if (at <= 0) return null;
  const rest = command.slice(at + fileToken.length + 1).trim();
  // Arguments after the file belong to the file's run, not to a selection.
  return rest === "" || !rest.includes("&&") ? command.slice(0, at) : null;
}
