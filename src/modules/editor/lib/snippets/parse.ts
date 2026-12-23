// VS Code snippet files, and their template language turned into the
// editor's own: tab stops, placeholders, choices, variables and transforms.

import { parseJson5 } from "@/lib/lang/json5";

export interface Snippet {
  name: string;
  /** What to type to get it. */
  prefixes: string[];
  body: string;
  description?: string;
  /** VS Code language ids; empty for every language. */
  languages: string[];
  from: string;
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string");

/** One file: `react.code-snippets` says its languages per snippet, `python.json` in its name. */
export function parseSnippetFile(text: string, fileName: string, from: string): Snippet[] {
  let root: unknown;
  try {
    root = parseJson5(text);
  } catch {
    return [];
  }
  if (!root || typeof root !== "object" || Array.isArray(root)) return [];
  const lang = fileName.toLowerCase().endsWith(".json") ? [fileName.slice(0, -5).toLowerCase()] : null;
  return Object.entries(root).flatMap(([name, raw]) => {
    const s = raw as { prefix?: unknown; body?: unknown; description?: unknown; scope?: unknown } | null;
    if (!s || typeof s !== "object" || s.body === undefined) return [];
    const scope = typeof s.scope === "string" ? s.scope.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean) : [];
    return [{ name, prefixes: list(s.prefix).filter(Boolean), body: list(s.body).join("\n"), description: list(s.description).join(" ") || undefined, languages: lang ?? scope, from }];
  });
}

export type Vars = Record<string, string | undefined>;

const words = (s: string) => s.split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
const MODS: Record<string, (s: string) => string> = {
  upcase: (s) => s.toUpperCase(),
  downcase: (s) => s.toLowerCase(),
  capitalize: (s) => s.charAt(0).toUpperCase() + s.slice(1),
  camelcase: (s) => words(s).map((w, i) => (i ? cap(w) : w.toLowerCase())).join(""),
  pascalcase: (s) => words(s).map(cap).join(""),
  snakecase: (s) => words(s).map((w) => w.toLowerCase()).join("_"),
  kebabcase: (s) => words(s).map((w) => w.toLowerCase()).join("-"),
};

/** `${1:/upcase}`, `$1`, `${1:+yes}`, `${1:?yes:no}`, `${1:-no}` in a transform's replacement. */
function format(f: string, m: readonly (string | undefined)[]): string {
  return f.replace(/\\([$}\\/])|\$(\d+)|\$\{(\d+)(?::(?:\/(\w+)|\+([^}]*)|\?([^:}]*):([^}]*)|-?([^}]*)))?\}/g, (_all, esc?: string, a?: string, b?: string, mod?: string, yes?: string, then?: string, no?: string, alt?: string) => {
    if (esc) return esc;
    const v = m[Number(a ?? b)] ?? "";
    if (mod) return (MODS[mod.toLowerCase()] ?? ((x) => x))(v);
    if (yes !== undefined) return v ? yes : "";
    if (then !== undefined) return v ? then : (no ?? "");
    return v || (alt ?? "");
  });
}

function transform(value: string, spec: string): string {
  // /regex/format/flags, where an escaped slash doesn't end a part.
  const parts = /^\/((?:\\.|[^\\/])*)\/((?:\\.|\$\{[^}]*\}|[^\\/])*)\/([a-z]*)$/s.exec(spec);
  if (!parts) return value;
  try {
    return value.replace(new RegExp(parts[1], parts[3].replace(/[^gimsu]/g, "")), (...m: unknown[]) => format(parts[2], m.filter((x, i) => i === 0 || typeof x === "string" || x === undefined) as string[]));
  } catch {
    return value;
  }
}

type Node = { text: string } | { stop: number; nodes: Node[] };

function parseBody(src: string, vars: Vars): Node[] {
  let i = 0;
  const read = (inside: boolean): Node[] => {
    const out: Node[] = [];
    let text = "";
    const flush = () => {
      if (text) out.push({ text });
      text = "";
    };
    const variable = (name: string, fallback: Node[] | null) => {
      const v = vars[name];
      if (v) text += v;
      else if (fallback) flush(), out.push(...fallback);
      else if (!(name in vars)) text += name;
    };
    while (i < src.length) {
      const c = src[i];
      if (c === "\\" && /[$}\\]/.test(src[i + 1] ?? "")) {
        text += src[i + 1];
        i += 2;
        continue;
      }
      if (inside && c === "}") break;
      const simple = c === "$" ? /^\$(?:(\d+)|([A-Za-z_]\w*))/.exec(src.slice(i)) : null;
      if (simple) {
        i += simple[0].length;
        if (simple[1]) flush(), out.push({ stop: Number(simple[1]), nodes: [] });
        else variable(simple[2], null);
        continue;
      }
      const open = c === "$" ? /^\$\{(?:(\d+)|([A-Za-z_]\w*))(?=[:}|/])/.exec(src.slice(i)) : null;
      if (!open) {
        text += c;
        i++;
        continue;
      }
      i += open[0].length;
      const kind = src[i];
      let nodes: Node[] | null = null;
      let spec: string | null = null;
      if (kind === "|") {
        const end = src.indexOf("|}", i);
        const choices = src.slice(i + 1, end < 0 ? undefined : end);
        // The first choice, ready to be typed over.
        nodes = [{ text: (/^(?:\\.|[^\\,])*/.exec(choices)?.[0] ?? "").replace(/\\(.)/g, "$1") }];
        i = end < 0 ? src.length : end + 1;
      } else if (kind === ":") {
        i++;
        nodes = read(true);
      } else if (kind === "/") {
        const m = /^\/(?:\\.|[^\\/])*\/(?:\\.|\$\{[^}]*\}|[^\\/])*\/[a-z]*/s.exec(src.slice(i));
        spec = m?.[0] ?? "";
        i += spec.length || 1;
      }
      if (src[i] === "}") i++;
      if (open[1]) flush(), out.push({ stop: Number(open[1]), nodes: nodes ?? [] });
      else if (spec) text += transform(vars[open[2]] ?? "", spec);
      else variable(open[2], nodes);
    }
    flush();
    return out;
  };
  return read(false);
}

/**
 * Stands in for a "{" that would start a tab stop. The library's own escape
 * (a backslash) puts later stops in the wrong place, so this same-length
 * character is swapped back as the text goes in.
 */
export const BRACE = "\uE000";

const plain = (nodes: readonly Node[]): string => nodes.map((n) => ("text" in n ? n.text : plain(n.nodes))).join("");

/** A VS Code body as a CodeMirror snippet template. */
export function toTemplate(body: string, vars: Vars): string {
  const nodes = parseBody(body, vars);
  // A stop repeated without text mirrors the one that has it.
  const names = new Map<number, string>();
  const learn = (list: readonly Node[]) => {
    for (const n of list) {
      if ("text" in n) continue;
      const t = plain(n.nodes);
      if (t && !names.has(n.stop)) names.set(n.stop, t);
      learn(n.nodes);
    }
  };
  learn(nodes);
  const lit = (t: string) => t.replace(/(?<=[$#])\{/g, BRACE);
  let ends = false;
  const write = (list: readonly Node[]): string =>
    list
      .map((n) => {
        if ("text" in n) return lit(n.text);
        if (n.stop === 0) ends = true;
        const name = names.get(n.stop) ?? "";
        // The editor's placeholders hold one line of plain text: a richer one is split into a stop and what follows.
        if (/[{}\n]/.test(name)) return `\${${n.stop}}${n.nodes.length ? write(n.nodes) : ""}`;
        return name ? `\${${n.stop}:${name}}` : `\${${n.stop}}`;
      })
      .join("");
  const out = write(nodes);
  return ends ? out : `${out}\${0}`;
}
