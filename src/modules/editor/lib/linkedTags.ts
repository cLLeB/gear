// Paired tags are edited together: change <div> and its </div> follows, in
// HTML, JSX, Vue, Svelte and Astro.

import { syntaxTree } from "@codemirror/language";
import { type ChangeSpec, EditorState, type Extension, type Range, StateField, Transaction } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { getFeature } from "@/modules/settings/useFeature";

type Span = { from: number; to: number };
export type TagPair = { open: Span; close: Span };

const OPEN = new Set(["OpenTag", "JSXOpenTag"]);
const CLOSE = new Set(["CloseTag", "JSXCloseTag"]);
const NAME = /^[\w$.:-]*$/;

const nameIn = (state: EditorState, tag: Span): Span | null => {
  const m = /^(<\/?\s*)([\w$.:-]+)/.exec(state.sliceDoc(tag.from, Math.min(tag.to, tag.from + 200)));
  return m && { from: tag.from + m[1].length, to: tag.from + m[0].length };
};
const touches = (s: Span, pos: number) => pos >= s.from && pos <= s.to;

/** The names of the tag at `pos` and of the one it belongs with. */
export function tagPairAt(state: EditorState, pos: number): TagPair | null {
  const tree = syntaxTree(state);
  for (const side of [-1, 1] as const) {
    let node = tree.resolveInner(pos, side);
    // The name, the tag it is in, and a little more for names with dots.
    for (let i = 0; i < 5 && node.parent && !OPEN.has(node.name) && !CLOSE.has(node.name); i++) node = node.parent;
    const element = OPEN.has(node.name) || CLOSE.has(node.name) ? node.parent : null;
    if (!element?.firstChild || !element.lastChild || !OPEN.has(element.firstChild.name) || !CLOSE.has(element.lastChild.name)) continue;
    const open = nameIn(state, element.firstChild);
    const close = nameIn(state, element.lastChild);
    if (!open || !close || !(touches(open, pos) || touches(close, pos))) continue;
    if (state.sliceDoc(open.from, open.to) === state.sliceDoc(close.from, close.to)) return { open, close };
  }
  return null;
}

// Kept while the cursor stays in the name: halfway through a change ("<></>")
// the text may be no tag at all.
const pairField = StateField.define<TagPair | null>({
  create: () => null,
  update(pair, tr) {
    if (!tr.docChanged && !tr.selection) return pair;
    if (!getFeature("editor.linkedTags") || tr.state.selection.ranges.length > 1) return null;
    const { head, empty } = tr.state.selection.main;
    if (pair) {
      const move = (s: Span) => ({ from: tr.changes.mapPos(s.from, -1), to: tr.changes.mapPos(s.to, 1) });
      const now = tr.docChanged ? { open: move(pair.open), close: move(pair.close) } : pair;
      const text = tr.state.sliceDoc(now.open.from, now.open.to);
      if ((touches(now.open, head) || touches(now.close, head)) && NAME.test(text) && text === tr.state.sliceDoc(now.close.from, now.close.to)) return now;
    }
    return empty || tr.state.selection.main.to - tr.state.selection.main.from < 100 ? tagPairAt(tr.state, head) : null;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (pair) => {
      if (!pair || pair.open.from === pair.open.to) return Decoration.none;
      const mark = Decoration.mark({ class: "cm-linked-tag" });
      const out: Range<Decoration>[] = [mark.range(pair.open.from, pair.open.to), mark.range(pair.close.from, pair.close.to)];
      return Decoration.set(out);
    }),
});

const follow = EditorState.transactionFilter.of((tr) => {
  const pair = tr.docChanged ? tr.startState.field(pairField, false) : null;
  if (!pair) return tr;
  const by = tr.annotation(Transaction.userEvent) ?? "";
  if (!/^(input|delete)\b/.test(by) || tr.startState.readOnly) return tr;
  const changes: { from: number; to: number; insert: string }[] = [];
  tr.changes.iterChanges((from, to, _a, _b, text) => changes.push({ from, to, insert: text.toString() }));
  for (const [mine, other] of [[pair.open, pair.close], [pair.close, pair.open]]) {
    if (!changes.every((c) => c.from >= mine.from && c.to <= mine.to && NAME.test(c.insert))) continue;
    const same: ChangeSpec[] = changes.map((c) => ({ from: other.from + c.from - mine.from, to: other.from + c.to - mine.from, insert: c.insert }));
    return [tr, { changes: same }];
  }
  return tr;
});

export function linkedTags(): Extension {
  return [pairField, follow, EditorView.baseTheme({ ".cm-linked-tag": { backgroundColor: "color-mix(in srgb, var(--primary) 14%, transparent)", borderRadius: "2px" } })];
}
