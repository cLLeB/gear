// Commenting on lines of a diff: a "+" beside the line under the pointer opens
// a box below it. With several lines selected the comment is about all of them.

import { type Extension, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, gutter, GutterMarker, ViewPlugin, WidgetType } from "@codemirror/view";
import { addComment, changeComment, type ReviewComment, useReview } from "./reviewStore";

interface Draft {
  from: number;
  to: number;
  /** An earlier comment being changed. */
  id?: string;
}

const setComments = StateEffect.define<ReviewComment[]>();
const setDraft = StateEffect.define<Draft | null>();

class AddMarker extends GutterMarker {
  toDOM() {
    const b = document.createElement("span");
    b.className = "gear-comment-add";
    b.textContent = "+";
    b.title = "Comment on this line for the AI";
    return b;
  }
}
const add = new AddMarker();

const button = (label: string, onClick: () => void, main = false) => {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (main) b.className = "main";
  b.onclick = onClick;
  return b;
};

class DraftWidget extends WidgetType {
  constructor(
    readonly draft: Draft,
    readonly path: string,
    readonly before: string,
  ) {
    super();
  }
  eq(o: DraftWidget) {
    return o.draft === this.draft;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "gear-comment";
    const area = document.createElement("textarea");
    area.placeholder = "What should change here?";
    area.value = this.before;
    area.rows = 2;
    area.setAttribute("aria-label", "Comment");
    const { from, to, id } = this.draft;
    const close = () => {
      view.dispatch({ effects: setDraft.of(null) });
      view.focus();
    };
    const save = () => {
      const text = area.value.trim();
      const doc = view.state.doc;
      if (id) changeComment(id, text);
      else if (text) addComment({ path: this.path, from, to, code: doc.sliceString(doc.line(from).from, doc.line(to).to), text });
      close();
    };
    area.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === "Escape") close();
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        save();
      }
    };
    const foot = document.createElement("div");
    foot.className = "foot";
    foot.append(button("Cancel", close), button(id ? "Save" : "Add comment", save, true));
    box.append(area, foot);
    requestAnimationFrame(() => area.focus());
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

class CommentWidget extends WidgetType {
  constructor(readonly comment: ReviewComment) {
    super();
  }
  eq(o: CommentWidget) {
    return o.comment === this.comment;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "gear-comment";
    const text = document.createElement("div");
    text.className = "text";
    text.textContent = this.comment.text;
    const foot = document.createElement("div");
    foot.className = "foot";
    const { id, from, to } = this.comment;
    foot.append(
      button("Edit", () => view.dispatch({ effects: setDraft.of({ from, to, id }) })),
      button("Delete", () => changeComment(id, "")),
    );
    box.append(text, foot);
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

const theme = EditorView.baseTheme({
  ".gear-comment-gutter": { width: "16px", cursor: "pointer" },
  ".gear-comment-gutter .cm-gutterElement": { padding: "0" },
  ".gear-comment-add": { display: "block", width: "14px", height: "14px", lineHeight: "13px", margin: "2px auto 0", borderRadius: "4px", textAlign: "center", fontSize: "12px", fontWeight: "600", color: "var(--primary-foreground)", background: "var(--primary)", opacity: "0" },
  ".cm-gutterElement:hover > .gear-comment-add": { opacity: "1" },
  ".gear-comment": { margin: "4px 12px 6px 8px", maxWidth: "640px", padding: "8px 10px", borderRadius: "8px", border: "1px solid color-mix(in srgb, var(--primary) 40%, transparent)", background: "var(--card)", color: "var(--foreground)", fontFamily: "var(--font-sans, sans-serif)", fontSize: "12px", lineHeight: "1.5", whiteSpace: "normal" },
  ".gear-comment .text": { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  ".gear-comment textarea": { width: "100%", resize: "vertical", background: "transparent", border: "none", outline: "none", font: "inherit", color: "inherit" },
  ".gear-comment .foot": { display: "flex", justifyContent: "flex-end", gap: "6px", marginTop: "4px" },
  ".gear-comment button": { padding: "2px 8px", borderRadius: "6px", fontSize: "11px", color: "var(--muted-foreground)", cursor: "pointer" },
  ".gear-comment button:hover": { background: "var(--muted)" },
  ".gear-comment button.main": { background: "var(--primary)", color: "var(--primary-foreground)" },
});

/** The lines a click on `line` is about. */
export function linesFor(line: number, selection: { from: number; to: number } | null): { from: number; to: number } {
  return selection && line >= selection.from && line <= selection.to ? selection : { from: line, to: line };
}

export function reviewComments(path: string): Extension {
  const mine = () => useReview.getState().comments.filter((c) => c.path === path);
  const field = StateField.define<{ comments: ReviewComment[]; draft: Draft | null; deco: DecorationSet }>({
    create: (state) => build(mine(), null, state.doc),
    update(v, tr) {
      let { comments, draft } = v;
      let changed = tr.docChanged;
      for (const e of tr.effects) {
        if (e.is(setComments)) [comments, changed] = [e.value, true];
        if (e.is(setDraft)) [draft, changed] = [e.value, true];
      }
      return changed ? build(comments, draft, tr.state.doc) : v;
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });
  function build(comments: ReviewComment[], draft: Draft | null, doc: { lines: number; line: (n: number) => { to: number } }) {
    const at: { line: number; widget: WidgetType }[] = comments.filter((c) => c.id !== draft?.id).map((c) => ({ line: Math.min(c.to, doc.lines), widget: new CommentWidget(c) }));
    if (draft) at.push({ line: Math.min(draft.to, doc.lines), widget: new DraftWidget(draft, path, comments.find((c) => c.id === draft.id)?.text ?? "") });
    const b = new RangeSetBuilder<Decoration>();
    for (const w of at.sort((x, y) => x.line - y.line)) b.add(doc.line(w.line).to, doc.line(w.line).to, Decoration.widget({ widget: w.widget, block: true, side: 1 }));
    return { comments, draft, deco: b.finish() };
  }
  return [
    field,
    theme,
    gutter({
      class: "gear-comment-gutter",
      lineMarker: () => add,
      domEventHandlers: {
        mousedown(view, block, e) {
          if ((e as MouseEvent).button !== 0) return false;
          const { doc, selection } = view.state;
          const s = selection.main;
          const chosen = s.empty ? null : { from: doc.lineAt(s.from).number, to: doc.lineAt(Math.max(s.from, s.to - 1)).number };
          view.dispatch({ effects: setDraft.of(linesFor(doc.lineAt(block.from).number, chosen)) });
          return true;
        },
      },
    }),
    ViewPlugin.define((view) => {
      let last = useReview.getState().comments;
      const stop = useReview.subscribe((s) => {
        if (s.comments === last) return;
        last = s.comments;
        view.dispatch({ effects: setComments.of(mine()) });
      });
      return { destroy: stop };
    }),
  ];
}
