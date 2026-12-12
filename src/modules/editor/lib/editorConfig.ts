/**
 * EditorConfig (https://editorconfig.org): the .editorconfig files above a
 * file decide its indentation, line endings, final newline and trailing
 * whitespace — the same for everyone on the project whatever their editor.
 * Pure: the caller supplies the files' text, nearest folder first.
 */

export type EditorConfigProps = {
  indent_style?: "tab" | "space";
  indent_size?: number;
  tab_width?: number;
  end_of_line?: "lf" | "crlf" | "cr";
  insert_final_newline?: boolean;
  trim_trailing_whitespace?: boolean;
};

type Section = { glob: string; props: Record<string, string> };
export type ParsedConfig = { root: boolean; sections: Section[] };

export function parseEditorConfig(text: string): ParsedConfig {
  const sections: Section[] = [];
  let root = false;
  let current: Section | null = null;
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const head = /^\[(.+)\]$/.exec(line);
    if (head) {
      current = { glob: head[1], props: {} };
      sections.push(current);
      continue;
    }
    const kv = /^([^=:]+?)\s*[=:]\s*(.*?)\s*(?:\s[#;].*)?$/.exec(line);
    if (!kv) continue;
    const key = kv[1].trim().toLowerCase();
    const value = kv[2].trim().toLowerCase();
    if (!current) {
      if (key === "root") root = value === "true";
    } else {
      current.props[key] = value;
    }
  }
  return { root, sections };
}

/** An EditorConfig glob as a RegExp over a path relative to the config's folder. */
export function globToRegExp(glob: string): RegExp {
  // Without a slash the pattern matches a file name at any depth.
  let g = glob.includes("/") ? glob.replace(/^\//, "") : `**/${glob}`;
  let out = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") {
        // "**/" may match no folders at all.
        if (g[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (c === "?") out += "[^/]";
    else if (c === "{") {
      const end = g.indexOf("}", i);
      if (end < 0) {
        out += "\\{";
        continue;
      }
      const body = g.slice(i + 1, end);
      const range = /^(-?\d+)\.\.(-?\d+)$/.exec(body);
      out += range ? `(?:${rangeAlternatives(Number(range[1]), Number(range[2]))})` : `(?:${body.split(",").map((p) => globToRegExp(`/${p}`).source.slice(1, -1)).join("|")})`;
      i = end;
    } else if (c === "[") {
      const end = g.indexOf("]", i);
      if (end < 0) out += "\\[";
      else {
        out += `[${g.slice(i + 1, end).replace(/^!/, "^").replace(/\\/g, "\\\\")}]`;
        i = end;
      }
    } else out += /[.+^$()|\\]/.test(c) ? `\\${c}` : c;
  }
  g = out;
  return new RegExp(`^${g}$`);
}

function rangeAlternatives(a: number, b: number): string {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  const nums: number[] = [];
  for (let n = lo; n <= hi && nums.length < 1000; n++) nums.push(n);
  return nums.join("|");
}

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

/**
 * The properties for `filePath`, from configs ordered nearest folder first.
 * Farther files apply first and nearer ones override; within a file, later
 * sections override earlier ones. Stops at the first root = true.
 */
export function resolveEditorConfig(filePath: string, configs: { dir: string; text: string }[]): EditorConfigProps {
  const file = norm(filePath);
  const chain: { dir: string; parsed: ParsedConfig }[] = [];
  for (const c of configs) {
    const parsed = parseEditorConfig(c.text);
    chain.push({ dir: norm(c.dir), parsed });
    if (parsed.root) break;
  }
  const merged: Record<string, string> = {};
  for (const { dir, parsed } of chain.reverse()) {
    const rel = file.toLowerCase().startsWith(`${dir.toLowerCase()}/`) ? file.slice(dir.length + 1) : null;
    if (rel === null) continue;
    for (const s of parsed.sections) if (globToRegExp(s.glob).test(rel)) Object.assign(merged, s.props);
  }
  const out: EditorConfigProps = {};
  if (merged.indent_style === "tab" || merged.indent_style === "space") out.indent_style = merged.indent_style;
  const size = merged.indent_size === "tab" ? Number(merged.tab_width) : Number(merged.indent_size);
  if (Number.isInteger(size) && size > 0 && size <= 16) out.indent_size = size;
  const tab = Number(merged.tab_width);
  if (Number.isInteger(tab) && tab > 0 && tab <= 16) out.tab_width = tab;
  if (merged.end_of_line === "lf" || merged.end_of_line === "crlf" || merged.end_of_line === "cr") out.end_of_line = merged.end_of_line;
  if (merged.insert_final_newline === "true" || merged.insert_final_newline === "false") out.insert_final_newline = merged.insert_final_newline === "true";
  if (merged.trim_trailing_whitespace === "true" || merged.trim_trailing_whitespace === "false") out.trim_trailing_whitespace = merged.trim_trailing_whitespace === "true";
  return out;
}

/** The indent unit text the props ask for, or null to keep the detected one. */
export function indentUnitFor(props: EditorConfigProps): string | null {
  if (props.indent_style === "tab") return "\t";
  if (props.indent_style === "space") return " ".repeat(props.indent_size ?? 4);
  if (props.indent_size) return " ".repeat(props.indent_size);
  return null;
}

/**
 * The same on-save fixes as minimal edits ({from, to, insert} over LF text),
 * so the cursor and undo history stay put instead of the whole doc being replaced.
 */
export function onSaveEdits(text: string, props: EditorConfigProps): { from: number; to: number; insert: string }[] {
  const edits: { from: number; to: number; insert: string }[] = [];
  if (props.trim_trailing_whitespace) {
    const re = /[ \t]+$/gm;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      edits.push({ from: m.index, to: m.index + m[0].length, insert: "" });
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  if (props.insert_final_newline === true && text.length > 0 && !text.endsWith("\n")) edits.push({ from: text.length, to: text.length, insert: "\n" });
  if (props.insert_final_newline === false) {
    const m = /\n+$/.exec(text);
    if (m) edits.push({ from: m.index, to: text.length, insert: "" });
  }
  // Ranges from the two passes can't overlap except at the very end; keep them sorted and disjoint.
  edits.sort((a, b) => a.from - b.from);
  return edits.filter((e, i) => i === 0 || e.from >= edits[i - 1].to);
}

/** The text after applying trim_trailing_whitespace and insert_final_newline (LF text). */
export function applyOnSave(text: string, props: EditorConfigProps): string {
  let out = text;
  if (props.trim_trailing_whitespace) out = out.replace(/[ \t]+$/gm, "");
  if (props.insert_final_newline === true && out.length > 0 && !out.endsWith("\n")) out += "\n";
  if (props.insert_final_newline === false) out = out.replace(/\n+$/, "");
  return out;
}
