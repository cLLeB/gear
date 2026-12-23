// A change shown in place: the lines that were there, in red above the ones
// that replaced them, with buttons for what can be done about it. For git
// changes and for what an AI wrote.

import { presentableDiff } from "@codemirror/merge";
import type { EditorState, Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { highlightText, markText } from "./highlightText";
import type { LineHunk } from "./textTools/lineChanges";

export interface ChangeAction {
  label: string;
  title?: string;
  kind?: "good" | "bad";
  run: (view: EditorView, hunk: LineHunk) => void;
}

/** Longer than this and only its size is worth showing. */
const MAX_OLD = 400;

class OldLines extends WidgetType {
  constructor(
    readonly hunk: LineHunk,
    readonly label: string,
    readonly actions: readonly ChangeAction[],
    readonly changed: readonly { from: number; to: number }[],
  ) {
    super();
  }
  private get key() {
    return `${this.hunk.from}:${this.hunk.to}:${this.label}:${this.changed.map((c) => `${c.from}-${c.to}`).join()}`;
  }
  eq(o: OldLines) {
    return o.key === this.key && o.actions === this.actions && o.hunk.old.join("\n") === this.hunk.old.join("\n");
  }
  get estimatedHeight() {
    return 24 + Math.min(this.hunk.old.length, MAX_OLD) * 20;
  }
  ignoreEvent() {
    return true;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "cm-old";
    dom.contentEditable = "false";
    const bar = dom.appendChild(document.createElement("div"));
    bar.className = "cm-old-bar";
    const label = bar.appendChild(document.createElement("span"));
    label.textContent = this.label;
    for (const a of this.actions) {
      const b = bar.appendChild(document.createElement("button"));
      b.type = "button";
      b.className = `cm-old-btn${a.kind ? ` cm-old-${a.kind}` : ""}`;
      b.textContent = a.label;
      if (a.title) b.title = a.title;
      b.onmousedown = (e) => e.preventDefault();
      b.onclick = () => a.run(view, this.hunk);
    }
    if (this.hunk.old.length) {
      const pre = dom.appendChild(document.createElement("div"));
      pre.className = "cm-old-lines";
      const shown = this.hunk.old.slice(0, MAX_OLD).join("\n");
      pre.append(highlightText(view.state, shown));
      markText(pre, this.changed, "cm-old-changed");
      if (this.hunk.old.length > MAX_OLD) pre.append(`\n… ${this.hunk.old.length - MAX_OLD} more lines`);
    }
    return dom;
  }
}

const newLine = Decoration.line({ class: "cm-new-line" });
const newText = Decoration.mark({ class: "cm-new-changed" });

/** What to draw for one hunk; collect them all and sort before use. */
export function showHunk(state: EditorState, hunk: LineHunk, label: string, actions: readonly ChangeAction[]): Range<Decoration>[] {
  const { doc } = state;
  const out: Range<Decoration>[] = [];
  const changed: { from: number; to: number }[] = [];
  if (hunk.to >= hunk.from) {
    const start = doc.line(hunk.from).from;
    const end = doc.line(hunk.to).to;
    for (let l = hunk.from; l <= hunk.to; l++) out.push(newLine.range(doc.line(l).from));
    if (hunk.old.length && hunk.old.length <= MAX_OLD && end - start < 20_000) {
      const old = hunk.old.join("\n");
      const now = doc.sliceString(start, end);
      const parts = presentableDiff(old, now, { scanLimit: 500 });
      // Where nearly everything differs, marking all of it says nothing.
      if (parts.reduce((n, p) => n + p.toB - p.fromB + p.toA - p.fromA, 0) < 0.7 * (old.length + now.length))
        for (const p of parts) {
          if (p.toA > p.fromA) changed.push({ from: p.fromA, to: p.toA });
          if (p.toB > p.fromB) out.push(newText.range(start + p.fromB, start + p.toB));
        }
    }
  }
  const past = hunk.from > doc.lines;
  out.push(Decoration.widget({ widget: new OldLines(hunk, label, actions, changed), block: true, side: past ? 1 : -1 }).range(past ? doc.length : doc.line(hunk.from).from));
  return out;
}

export const oldLinesTheme = EditorView.baseTheme({
  ".cm-old": { position: "relative" },
  ".cm-old-bar": { display: "flex", alignItems: "center", gap: "4px", padding: "2px 6px", fontFamily: "var(--font-sans, system-ui)", fontSize: "11px", color: "var(--muted-foreground)", "& > span": { marginRight: "6px" } },
  ".cm-old-btn": { font: "inherit", lineHeight: "18px", padding: "0 7px", borderRadius: "5px", border: "1px solid var(--border)", background: "var(--popover)", color: "var(--foreground)", cursor: "pointer" },
  ".cm-old-btn:hover": { background: "var(--accent)" },
  ".cm-old-good": { color: "#22a35a" },
  ".cm-old-bad": { color: "#e5484d" },
  ".cm-old-lines": { whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: "0 2px 0 6px", background: "rgba(229, 72, 77, 0.10)", userSelect: "text", cursor: "text" },
  ".cm-old-changed": { background: "rgba(229, 72, 77, 0.28)", borderRadius: "2px" },
  ".cm-new-line": { backgroundColor: "rgba(34, 197, 94, 0.10)" },
  ".cm-new-changed": { backgroundColor: "rgba(34, 197, 94, 0.25)", borderRadius: "2px" },
});
