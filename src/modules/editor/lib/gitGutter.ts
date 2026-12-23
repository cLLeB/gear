// Git change markers in the editor gutter (VS Code's "dirty diff"): bars for
// added and modified lines and a wedge where lines were deleted, comparing
// the live buffer against the staged (index) version of the file. A click on
// one shows what was there, to put it back or stage it. Diffing is debounced
// and skipped for very large files.

import { RangeSet, StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, gutter, GutterMarker, keymap, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { toast } from "sonner";
import { native } from "@/modules/ai/lib/native";
import { getFeature } from "@/modules/settings/useFeature";
import { applyLineRange, GIT_CHANGED_EVENT } from "@/modules/git-actions/partialApply";
import { editorFile } from "./activeEditor";
import { type ChangeAction, oldLinesTheme, showHunk } from "./oldLines";
import { changesOf, type ChangeKind, hunkAt, type LineHunk, lineHunks, revertHunk } from "./textTools/lineChanges";

const MAX_LINES = 20_000;

class ChangeMarker extends GutterMarker {
  constructor(readonly kind: ChangeKind) {
    super();
  }
  eq(o: ChangeMarker) {
    return o.kind === this.kind;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = `cm-git-${this.kind}`;
    el.title = `${this.kind === "deleted" ? "Lines deleted here" : this.kind === "added" ? "Added line" : "Modified line"}: click to see, undo or stage`;
    return el;
  }
}
const MARKERS: Record<ChangeKind, ChangeMarker> = {
  added: new ChangeMarker("added"),
  modified: new ChangeMarker("modified"),
  deleted: new ChangeMarker("deleted"),
};

interface Base {
  text: string;
  repoRoot: string;
  relPath: string;
}
const setBase = StateEffect.define<Base | null>();
const setChanges = StateEffect.define<LineHunk[]>();
/** Show the change at this place, or none. */
const showAt = StateEffect.define<number | null>();

const baseField = StateField.define<Base | null>({
  create: () => null,
  update: (v, tr) => {
    for (const e of tr.effects) if (e.is(setBase)) return e.value;
    return v;
  },
});

interface Shown {
  hunks: LineHunk[];
  markers: RangeSet<GutterMarker>;
  /** Where the change being looked at is. */
  open: number | null;
  deco: DecorationSet;
}

function draw(state: EditorState, hunks: LineHunk[], open: number | null): Pick<Shown, "open" | "deco"> {
  const at = open === null ? null : hunkAt(hunks, state.doc.lineAt(Math.min(open, state.doc.length)).number, state.doc.lines);
  if (!at) return { open: null, deco: Decoration.none };
  const label = hunks.length > 1 ? `Change ${hunks.indexOf(at) + 1} of ${hunks.length}` : "Change";
  return { open, deco: Decoration.set(showHunk(state, at, label, ACTIONS), true) };
}

const changesField = StateField.define<Shown>({
  create: () => ({ hunks: [], markers: RangeSet.empty, open: null, deco: Decoration.none }),
  update(v, tr) {
    let next = v;
    if (tr.docChanged) next = { hunks: v.hunks, markers: v.markers.map(tr.changes), open: v.open === null ? null : tr.changes.mapPos(v.open, 1), deco: v.deco.map(tr.changes) };
    for (const e of tr.effects) {
      if (e.is(setChanges)) {
        const { doc } = tr.state;
        const ranges = changesOf(e.value, doc.lines).map((c) => MARKERS[c.kind].range(doc.line(c.line).from));
        next = { hunks: e.value, markers: RangeSet.of(ranges, true), ...draw(tr.state, e.value, next.open) };
      } else if (e.is(showAt)) next = { ...next, ...draw(tr.state, next.hunks, e.value) };
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

function compute(state: EditorState): LineHunk[] {
  const base = state.field(baseField);
  if (base === null || state.doc.lines > MAX_LINES || !getFeature("editor.gitGutter")) return [];
  return lineHunks(base.text, state.doc.toString());
}

const startOf = (state: EditorState, h: LineHunk) => state.doc.line(Math.min(h.from, state.doc.lines)).from;

/** The hunk at a place with the text as it is right now, not as it was when last compared. */
function fresh(view: EditorView, at = view.state.field(changesField, false)?.open ?? view.state.selection.main.head): LineHunk | null {
  const { state } = view;
  if (!state.field(baseField, false)) return null;
  return hunkAt(compute(state), state.doc.lineAt(at).number, state.doc.lines);
}

const NONE = "There is no git change here";

export function closeChange(view: EditorView): boolean {
  if ((view.state.field(changesField, false)?.open ?? null) === null) return false;
  view.dispatch({ effects: showAt.of(null) });
  return true;
}

export function undoChange(view: EditorView): boolean {
  const h = fresh(view);
  if (!h) toast.info(NONE);
  else if (!view.state.readOnly) {
    const change = revertHunk(view.state.doc, h);
    view.dispatch({ changes: change, selection: { anchor: Math.min(change.from, view.state.doc.length - (change.to - change.from) + change.insert.length) }, effects: showAt.of(null), userEvent: "revert", scrollIntoView: true });
    view.focus();
  }
  return true;
}

export function stageChange(view: EditorView): boolean {
  void (async () => {
    if (!fresh(view)) return toast.info(NONE);
    // Git stages from the file, so it has to have what is on screen. Saving may tidy the text: look again after.
    const file = editorFile(view);
    if (file?.isDirty()) await file.save();
    if (file?.isDirty()) return toast.error("Couldn't stage that", { description: "The file has to be saved first." });
    const base = view.state.field(baseField);
    const h = fresh(view);
    if (!h || !base) return toast.info(NONE);
    const error = await applyLineRange(base.repoRoot, base.relPath, "stage", h.from, Math.max(h.from, h.to));
    if (error) toast.error("Couldn't stage that", { description: error });
    else view.dispatch({ effects: showAt.of(null) });
  })();
  return true;
}

/** Show the change at the cursor; if it is already open, or there is none here, the next or previous one. */
export function showChange(view: EditorView, dir: 1 | -1 = 1): boolean {
  const field = view.state.field(changesField, false);
  if (!field?.hunks.length) return false;
  const here = field.open === null ? hunkAt(field.hunks, view.state.doc.lineAt(view.state.selection.main.head).number, view.state.doc.lines) : null;
  if (!here) return gotoChange(view, dir, true);
  view.dispatch({ effects: showAt.of(startOf(view.state, here)) });
  return true;
}

const ACTIONS: readonly ChangeAction[] = [
  { label: "Undo", title: "Put the old lines back (you can undo that too)", kind: "bad", run: undoChange },
  { label: "Stage", title: "Add this change to the next commit", kind: "good", run: stageChange },
  { label: "↑", title: "Previous change (Shift+Alt+F3)", run: (v) => showChange(v, -1) },
  { label: "↓", title: "Next change (Alt+F3)", run: (v) => showChange(v, 1) },
  { label: "✕", title: "Close (Esc)", run: closeChange },
];

export async function loadBase(path: string): Promise<Base | null> {
  const dir = path.replace(/[\\/][^\\/]*$/, "");
  const repo = await native.gitResolveRepo(dir).catch(() => null);
  if (!repo) return null;
  const root = repo.repoRoot.replace(/\\/g, "/").replace(/\/+$/, "");
  const rel = path.replace(/\\/g, "/").slice(root.length + 1);
  try {
    const res = await native.gitDiffContent(repo.repoRoot, rel, false);
    // The editor works with plain line breaks, whatever the repository keeps.
    return res.isBinary ? null : { text: res.originalContent.replace(/\r\n?/g, "\n"), repoRoot: repo.repoRoot, relPath: rel };
  } catch {
    return null; // untracked, or not readable from the index
  }
}

export function gitGutter(getPath: () => string | null) {
  return [
    baseField,
    changesField,
    gutter({
      class: "cm-git-gutter",
      markers: (v) => v.state.field(changesField).markers,
      domEventHandlers: {
        mousedown(view, block, event) {
          if ((event as MouseEvent).button !== 0) return false;
          const { hunks, open } = view.state.field(changesField);
          const { doc } = view.state;
          const hunk = hunkAt(hunks, doc.lineAt(block.from).number, doc.lines);
          if (!hunk) return false;
          const same = open !== null && hunkAt(hunks, doc.lineAt(open).number, doc.lines) === hunk;
          view.dispatch({ effects: showAt.of(same ? null : startOf(view.state, hunk)) });
          event.preventDefault();
          return true;
        },
      },
    }),
    ViewPlugin.fromClass(
      class {
        timer: ReturnType<typeof setTimeout> | null = null;
        loading = false;
        again = false;
        onFocus = () => void this.reload();
        onGit = () => void this.reload();
        constructor(readonly view: EditorView) {
          view.contentDOM.addEventListener("focus", this.onFocus);
          window.addEventListener(GIT_CHANGED_EVENT, this.onGit);
          void this.reload();
        }
        async reload() {
          const path = getPath();
          if (this.loading) this.again = true;
          if (!path || this.loading) return;
          this.loading = true;
          try {
            const base = await loadBase(path);
            if (!this.view.dom.isConnected) return;
            this.view.dispatch({ effects: setBase.of(base) });
            this.schedule(0);
          } finally {
            this.loading = false;
            if (this.again) {
              this.again = false;
              void this.reload();
            }
          }
        }
        schedule(ms: number) {
          if (this.timer) clearTimeout(this.timer);
          this.timer = setTimeout(() => {
            this.timer = null;
            if (!this.view.dom.isConnected) return;
            this.view.dispatch({ effects: setChanges.of(compute(this.view.state)) });
          }, ms);
        }
        update(u: ViewUpdate) {
          if (u.docChanged) this.schedule(300);
        }
        destroy() {
          if (this.timer) clearTimeout(this.timer);
          this.view.contentDOM.removeEventListener("focus", this.onFocus);
          window.removeEventListener(GIT_CHANGED_EVENT, this.onGit);
        }
      },
    ),
    keymap.of([
      { key: "Escape", run: closeChange },
      { key: "Alt-F3", preventDefault: true, run: (v) => showChange(v, 1) },
      { key: "Shift-Alt-F3", preventDefault: true, run: (v) => showChange(v, -1) },
    ]),
    oldLinesTheme,
    EditorView.baseTheme({
      ".cm-git-gutter": { width: "9px" },
      ".cm-git-gutter .cm-gutterElement": { padding: "0" },
      ".cm-git-gutter .cm-gutterElement > div": { cursor: "pointer" },
      ".cm-git-gutter .cm-gutterElement:hover > .cm-git-added, .cm-git-gutter .cm-gutterElement:hover > .cm-git-modified": { borderLeftWidth: "7px" },
      ".cm-git-added": { height: "100%", borderLeft: "3px solid #22c55e" },
      ".cm-git-modified": { height: "100%", borderLeft: "3px solid #3b82f6" },
      ".cm-git-deleted": {
        width: "0",
        height: "0",
        borderTop: "4px solid transparent",
        borderBottom: "4px solid transparent",
        borderLeft: "5px solid #ef4444",
        marginTop: "-4px",
      },
    }),
  ];
}

/** Jump to the next/previous changed hunk, wrapping. */
export function gotoChange(view: EditorView, dir: 1 | -1, show = false): boolean {
  const field = view.state.field(changesField, false);
  const { doc } = view.state;
  const starts = (field?.hunks ?? []).map((h) => Math.min(h.from, doc.lines));
  if (!field || starts.length === 0) return false;
  const cur = doc.lineAt(show && field.open !== null ? field.open : view.state.selection.main.head).number;
  const target =
    dir > 0 ? (starts.find((l) => l > cur) ?? starts[0]) : ([...starts].reverse().find((l) => l < cur) ?? starts[starts.length - 1]);
  const pos = doc.line(target).from;
  view.dispatch({ selection: { anchor: pos }, effects: [EditorView.scrollIntoView(pos, { y: "center" }), ...(show || field.open !== null ? [showAt.of(pos)] : [])] });
  return true;
}
