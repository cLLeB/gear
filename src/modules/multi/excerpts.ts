// Shows only some lines of a file in an editor. The rest is folded into bars
// that open on a click; the text is all there, so saving, checking and line
// numbers work as in any editor.

import { EditorState, type Extension, StateEffect, StateField, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { hiddenLines, type Span } from "./model";

const STEP = 10;

/** Shows the lines between these positions. */
const reveal = StateEffect.define<{ from: number; to: number }>({ map: (r, c) => ({ from: c.mapPos(r.from, 1), to: c.mapPos(r.to, -1) }) });

class HiddenBar extends WidgetType {
  constructor(readonly lines: number) {
    super();
  }
  eq(o: HiddenBar) {
    return o.lines === this.lines;
  }
  get estimatedHeight() {
    return 24;
  }
  ignoreEvent() {
    return true;
  }
  toDOM(view: EditorView) {
    const bar = document.createElement("div");
    bar.className = "cm-hidden-lines";
    const range = () => {
      const at = view.posAtDOM(bar);
      let found: { from: number; to: number } | null = null;
      view.state.field(hiddenField).between(at, at, (from, to) => {
        found = { from, to };
        return false;
      });
      return found as { from: number; to: number } | null;
    };
    const button = (label: string, title: string, part: (r: { from: number; to: number }) => { from: number; to: number }) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.title = title;
      b.onmousedown = (e) => e.preventDefault();
      b.onclick = () => {
        const r = range();
        if (r) view.dispatch({ effects: reveal.of(part(r)) });
      };
      bar.append(b);
    };
    const { doc } = view.state;
    const few = this.lines <= STEP;
    if (!few) button("↓", `Show ${STEP} more lines below`, (r) => ({ from: r.from, to: view.state.doc.line(Math.min(doc.lines, view.state.doc.lineAt(r.from).number + STEP - 1)).to }));
    button(`${this.lines} lines`, "Show these lines", (r) => r);
    if (!few) button("↑", `Show ${STEP} more lines above`, (r) => ({ from: view.state.doc.line(Math.max(1, view.state.doc.lineAt(r.to).number - STEP + 1)).from, to: r.to }));
    return bar;
  }
}

function barsFor(state: EditorState, ranges: readonly { from: number; to: number }[]): DecorationSet {
  return Decoration.set(
    ranges
      .filter((r) => r.to > r.from)
      .map((r) => Decoration.replace({ block: true, widget: new HiddenBar(state.doc.lineAt(r.to).number - state.doc.lineAt(r.from).number + 1) }).range(r.from, r.to)),
  );
}

const rangesOf = (set: DecorationSet) => {
  const out: { from: number; to: number }[] = [];
  for (const i = set.iter(); i.value; i.next()) out.push({ from: i.from, to: i.to });
  return out;
};

const spansField = StateField.define<readonly Span[]>({ create: () => [], update: (v) => v });

function initial(state: EditorState): DecorationSet {
  // The editor can exist a moment before its text does.
  if (!state.doc.length) return Decoration.none;
  return barsFor(state, hiddenLines(state.field(spansField), state.doc.lines).map((h) => ({ from: state.doc.line(h.from).from, to: state.doc.line(h.to).to })));
}

const hiddenField: StateField<DecorationSet> = StateField.define<DecorationSet>({
  create: initial,
  update(set, tr) {
    if (tr.docChanged && !tr.startState.doc.length) return initial(tr.state);
    if (!set.size) return set;
    let ranges = rangesOf(tr.docChanged ? set.map(tr.changes) : set);
    const before = ranges;
    for (const e of tr.effects) {
      if (!e.is(reveal)) continue;
      const { from, to } = e.value;
      ranges = ranges.flatMap((r) => {
        if (to < r.from || from > r.to) return [r];
        const { doc } = tr.state;
        // What stays hidden on either side ends and starts at whole lines.
        const above = from > r.from ? [{ from: r.from, to: doc.lineAt(from).from - 1 }] : [];
        const below = to < r.to ? [{ from: doc.lineAt(to).to + 1, to: r.to }] : [];
        return [...above, ...below];
      });
    }
    // The cursor went into folded lines: a search result, an undo, "go to line".
    if (tr.selection) for (const s of tr.state.selection.ranges) ranges = ranges.filter((r) => s.head < r.from || s.head > r.to);
    // A change inside folded lines leaves them folded, but their number may differ.
    return ranges === before && !tr.docChanged ? set : barsFor(tr.state, ranges);
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Keeps typing and deleting next to a fold from reaching into it. */
const protectHidden = EditorState.changeFilter.of((tr) => {
  if (!tr.isUserEvent("delete") && !tr.isUserEvent("input.type") && !tr.isUserEvent("input.paste") && !tr.isUserEvent("move")) return true;
  const set = tr.startState.field(hiddenField, false);
  if (!set?.size) return true;
  const { length } = tr.startState.doc;
  return rangesOf(set).flatMap((r) => [Math.max(0, r.from - 1), Math.min(length, r.to + 1)]);
});

/** Moving the cursor steps over a fold instead of opening it. */
const stepOver = EditorState.transactionFilter.of((tr: Transaction) => {
  if (!tr.selection || tr.docChanged || !tr.isUserEvent("select") || tr.isUserEvent("select.search")) return tr;
  const set = tr.startState.field(hiddenField, false);
  if (!set?.size) return tr;
  const { head } = tr.selection.main;
  const r = rangesOf(set).find((x) => head >= x.from && head <= x.to);
  if (!r) return tr;
  const forward = head >= tr.startState.selection.main.head;
  const { length } = tr.startState.doc;
  const past = forward ? r.to + 1 : r.from - 1;
  // Nothing on that side: stay on the near one.
  const to = past < 0 || past > length ? (forward ? r.from - 1 : r.to + 1) : past;
  const target = Math.max(0, Math.min(length, to));
  return [tr, { selection: { anchor: tr.selection.main.empty ? target : tr.selection.main.anchor, head: target }, sequential: true }];
});

const theme = EditorView.theme({
  ".cm-hidden-lines": {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "2px",
    height: "20px",
    margin: "2px 0",
    borderRadius: "4px",
    background: "color-mix(in oklab, var(--muted) 45%, transparent)",
    color: "var(--muted-foreground)",
    font: "11px var(--font-sans, sans-serif)",
    userSelect: "none",
  },
  ".cm-hidden-lines button": { padding: "0 8px", height: "20px", borderRadius: "4px", cursor: "pointer" },
  ".cm-hidden-lines button:hover": { color: "var(--foreground)", background: "var(--accent)" },
});

export function excerpts(spans: readonly Span[]): Extension {
  return [spansField.init(() => spans), hiddenField, protectHidden, stepOver, theme, EditorView.scrollMargins.of(() => ({ top: 40, bottom: 24 }))];
}

/** Lines folded away right now. */
export const foldedLines = (state: EditorState): Span[] => rangesOf(state.field(hiddenField)).map((r) => ({ from: state.doc.lineAt(r.from).number, to: state.doc.lineAt(r.to).number }));
export const revealLines = (from: number, to: number) => reveal.of({ from, to });
