// The Markdown preview's text work: front matter, heading anchors, links and
// images relative to the file, and lining the page up with source lines.

/**
 * Leaves YAML front matter out of the page. Its lines stay as empty ones, so
 * line numbers still match the file.
 */
export function withoutFrontMatter(text: string): string {
  const m = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m || !/^\s*[\w"'-]+[ \t]*:/m.test(m[0])) return text;
  return "\n".repeat(m[0].split("\n").length - 1) + text.slice(m[0].length);
}

/** GitHub's anchor for a heading. */
export function headingSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

const dirOf = (path: string) => path.replace(/\\/g, "/").replace(/\/[^/]*$/, "");

/** The file a link or image in `from` points at, or null when it isn't a local file. */
export function localTarget(from: string, href: string, root?: string | null): { path: string; anchor: string } | null {
  if (!href || href.startsWith("#") || href.startsWith("//") || /^[a-z][a-z0-9+.-]+:/i.test(href)) return null;
  const [rest, anchor = ""] = href.split("#", 2);
  let rel = rest.split("?")[0];
  try {
    rel = decodeURIComponent(rel);
  } catch {
    // A plain "%" in a file name.
  }
  const base = rel.startsWith("/") ? (root ?? "").replace(/\\/g, "/").replace(/\/+$/, "") : dirOf(from);
  const out: string[] = [];
  for (const part of `${base}/${rel}`.split("/")) {
    if (part === "..") {
      if (out.length > 1) out.pop();
    } else if (part !== "." && (part !== "" || out.length === 0)) out.push(part);
  }
  return { path: out.join("/"), anchor };
}

export interface Anchor {
  line: number;
  top: number;
}

/** Scroll position for a source line, between the two blocks around it. */
export function topForLine(anchors: readonly Anchor[], line: number, end: Anchor): number {
  let before: Anchor = { line: 1, top: 0 };
  for (const a of [...anchors, end]) {
    if (a.line > line) return before.top + ((line - before.line) / (a.line - before.line)) * (a.top - before.top);
    if (a.top >= before.top) before = a;
  }
  return before.top;
}

/** Source line at a scroll position: the reverse of `topForLine`. */
export function lineForTop(anchors: readonly Anchor[], top: number, end: Anchor): number {
  let before: Anchor = { line: 1, top: 0 };
  for (const a of [...anchors, end]) {
    if (a.top > top) return before.line + ((top - before.top) / (a.top - before.top)) * (a.line - before.line);
    if (a.line >= before.line) before = a;
  }
  return before.line;
}

interface HastNode {
  type: string;
  tagName?: string;
  position?: { start: { line: number } };
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

const BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "pre", "blockquote", "table", "tr", "hr", "img", "ul", "ol", "details"]);

/** Keeps each link and image address as written: the cleaning step makes relative ones start at "/". */
export function rehypeWrittenAddresses() {
  return (tree: HastNode) => {
    const walk = (n: HastNode) => {
      const url = n.tagName === "a" ? n.properties?.href : n.tagName === "img" ? n.properties?.src : undefined;
      if (typeof url === "string") n.properties = { ...n.properties, "data-written": url };
      for (const c of n.children ?? []) walk(c);
    };
    walk(tree);
  };
}

/** Marks each block with the source line it starts on. */
export function rehypeSourceLines() {
  return (tree: HastNode) => {
    const walk = (n: HastNode) => {
      if (n.type === "element" && n.position && BLOCKS.has(n.tagName ?? "")) n.properties = { ...n.properties, "data-line": n.position.start.line };
      for (const c of n.children ?? []) walk(c);
    };
    walk(tree);
  };
}
