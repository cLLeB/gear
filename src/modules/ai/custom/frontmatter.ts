// The small YAML header of SKILL.md, command and agent files. Only what those
// files use: scalars, quoted strings, folded/literal blocks and flat lists.

export type Meta = Record<string, string | string[]>;

const unquote = (s: string) => {
  const t = s.trim();
  if (/^".*"$/s.test(t)) return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, "\n");
  if (/^'.*'$/s.test(t)) return t.slice(1, -1).replace(/''/g, "'");
  return t.replace(/\s+#.*$/, "");
};

export function parseFrontmatter(text: string): { meta: Meta; body: string } {
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src);
  if (!m) return { meta: {}, body: src.trim() };
  const meta: Meta = {};
  const lines = m[1].split("\n");
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    const [, key, raw] = kv;
    // Everything indented below belongs to this key.
    const block: string[] = [];
    while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || /^- /.test(lines[i + 1]) || (lines[i + 1] === "" && block.length))) block.push(lines[++i]);
    const value = raw.trim();
    if (/^[|>][+-]?$/.test(value)) {
      const text = block.map((l) => l.trim());
      meta[key] = (value[0] === "|" ? text.join("\n") : text.join(" ").replace(/ {2,}/g, "\n")).trim();
    } else if (!value && block.some((l) => /^\s*- /.test(l))) {
      meta[key] = block.filter((l) => /^\s*- /.test(l)).map((l) => unquote(l.replace(/^\s*- /, "")));
    } else if (/^\[.*\]$/.test(value)) {
      meta[key] = value.slice(1, -1).split(",").map(unquote).filter(Boolean);
    } else meta[key] = unquote([value, ...block.map((l) => l.trim())].join(" "));
  }
  return { meta, body: src.slice(m[0].length).trim() };
}

export const str = (v: Meta[string] | undefined): string => (Array.isArray(v) ? v.join(", ") : (v ?? "")).trim();
export const list = (v: Meta[string] | undefined): string[] => (Array.isArray(v) ? v : (v ?? "").split(",")).map((s) => s.trim()).filter(Boolean);
export const flag = (v: Meta[string] | undefined): boolean => /^(true|yes)$/i.test(str(v));
