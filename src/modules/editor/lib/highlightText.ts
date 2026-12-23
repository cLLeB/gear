import { highlightingFor, language } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { highlightCode } from "@lezer/highlight";

/** Text as this editor would colour it, for showing outside its document. */
export function highlightText(state: EditorState, text: string): DocumentFragment {
  const out = document.createDocumentFragment();
  const lang = state.facet(language);
  if (!lang) {
    out.append(text);
    return out;
  }
  highlightCode(
    text,
    lang.parser.parse(text),
    { style: (tags) => highlightingFor(state, tags) },
    (code, classes) => {
      if (!classes) return void out.append(code);
      const span = document.createElement("span");
      span.className = classes;
      span.textContent = code;
      out.append(span);
    },
    () => out.append("\n"),
  );
  return out;
}

/** Wrap these stretches of an element's text, whatever elements they cross. */
export function markText(root: HTMLElement, ranges: readonly { from: number; to: number }[], className: string): void {
  if (!ranges.length) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: { node: globalThis.Text; at: number }[] = [];
  let at = 0;
  for (let n = walker.nextNode() as globalThis.Text | null; n; n = walker.nextNode() as globalThis.Text | null) {
    nodes.push({ node: n, at });
    at += n.data.length;
  }
  for (const { node, at } of nodes) {
    const { data } = node;
    const cuts = ranges.map((r) => [Math.max(0, r.from - at), Math.min(data.length, r.to - at)] as const).filter(([a, b]) => a < b);
    if (!cuts.length) continue;
    const parts: (string | Node)[] = [];
    let done = 0;
    for (const [a, b] of cuts) {
      const m = document.createElement("span");
      m.className = className;
      m.textContent = data.slice(a, b);
      parts.push(data.slice(done, a), m);
      done = b;
    }
    node.replaceWith(...parts, data.slice(done));
  }
}
