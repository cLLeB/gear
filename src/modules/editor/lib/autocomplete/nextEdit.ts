// Predicts the next edit, not just the rest of the line: after a change, the
// model is asked what follows from it (the same rename further down, the
// call that needs the new argument). It is drawn where it would go; Tab goes
// there when that is out of sight, and applies it.

import { closeCompletion, completionStatus, hasNextSnippetField, selectedCompletion } from "@codemirror/autocomplete";
import { presentableDiff } from "@codemirror/merge";
import { type EditorState, type Extension, Prec, type Range, StateEffect, StateField, type Text, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, type PluginValue, showTooltip, type Tooltip, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { toast } from "sonner";
import { getFeature } from "@/modules/settings/useFeature";
import { fromDisk } from "../externalFormat";
import { highlightText, markText } from "../highlightText";
import { lineHunks } from "../textTools/lineChanges";
import { type AutocompleteContext, hasProviderKey, showsCompletion } from "./inlineExtension";
import { type Edited, NEXT_EDIT_SYSTEM, type NextEdit, nextEditPrompt, readNextEdit } from "./nextEditPrompt";
import { askCompletionModel } from "./provider";

const PAUSE_MS = 700;
const CHAIN_MS = 80;
/** Edits closer together than this are one. */
const BURST_MS = 1500;
const KEEP_BURSTS = 4;
const MAX_FILE = 400_000;
const ELSEWHERE_MS = 5 * 60_000;

const setNext = StateEffect.define<NextEdit | null>();

const visible = (view: EditorView, pos: number) => {
  const c = view.coordsAtPos(pos);
  const box = view.scrollDOM.getBoundingClientRect();
  return !!c && c.top >= box.top && c.bottom <= box.bottom;
};

class Preview extends WidgetType {
  constructor(
    readonly text: string,
    readonly changed: readonly { from: number; to: number }[],
  ) {
    super();
  }
  eq(o: Preview) {
    return o.text === this.text;
  }
  get estimatedHeight() {
    return this.text.split("\n").length * 20;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "cm-next-edit";
    const code = dom.appendChild(document.createElement("span"));
    code.append(highlightText(view.state, this.text));
    markText(code, this.changed, "cm-new-changed");
    const key = dom.appendChild(document.createElement("kbd"));
    key.textContent = "Tab";
    dom.title = "Click or press Tab to apply, Esc to dismiss";
    dom.onmousedown = (e) => {
      e.preventDefault();
      apply(view);
    };
    return dom;
  }
  ignoreEvent() {
    return true;
  }
}

function draw(state: EditorState, e: NextEdit): DecorationSet {
  const { doc } = state;
  const out: Range<Decoration>[] = [];
  const old = doc.sliceString(e.from, e.to);
  if (!e.insert) {
    out.push(Decoration.mark({ class: "cm-next-gone" }).range(e.from, e.to));
    out.push(Decoration.widget({ widget: new Preview("", []), side: 1 }).range(e.to));
    return Decoration.set(out, true);
  }
  if (e.from === e.to) {
    // Whole new lines, before this position or after it.
    const above = e.insert.endsWith("\n");
    out.push(Decoration.widget({ widget: new Preview(e.insert.replace(/^\n|\n$/g, ""), []), block: true, side: above ? -1 : 1 }).range(e.from));
    return Decoration.set(out, true);
  }
  const parts = presentableDiff(old, e.insert, { scanLimit: 500 });
  for (const p of parts) if (p.toA > p.fromA) out.push(Decoration.mark({ class: "cm-next-gone" }).range(e.from + p.fromA, e.from + p.toA));
  out.push(Decoration.widget({ widget: new Preview(e.insert, parts.filter((p) => p.toB > p.fromB).map((p) => ({ from: p.fromB, to: p.toB }))), block: true, side: 1 }).range(e.to));
  return Decoration.set(out, true);
}

const nextField = StateField.define<{ edit: NextEdit; deco: DecorationSet } | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setNext)) return e.value && { edit: e.value, deco: draw(tr.state, e.value) };
    // Whatever is typed now may change what comes next, and Tab can only mean one thing.
    return tr.docChanged || (v && showsCompletion(tr.state)) ? null : v;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v?.deco ?? Decoration.none),
});

/** By the cursor while the edit is somewhere out of sight. */
const setAway = StateEffect.define<Tooltip | null>();
const awayField = StateField.define<Tooltip | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) {
      if (e.is(setAway)) return e.value;
      if (e.is(setNext)) return null;
    }
    return tr.docChanged ? null : v && tr.selection ? { ...v, pos: tr.state.selection.main.head } : v;
  },
  provide: (f) => showTooltip.from(f),
});

function awayHint(state: EditorState, line: number): Tooltip {
  return {
    pos: state.selection.main.head,
    above: false,
    create() {
      const dom = document.createElement("div");
      dom.className = "cm-next-away";
      const key = document.createElement("kbd");
      key.textContent = "Tab";
      dom.append(key, ` next edit: line ${line}`);
      return { dom };
    },
  };
}

function apply(view: EditorView): boolean {
  const next = view.state.field(nextField, false);
  if (!next || view.state.readOnly) return false;
  const { from, to, insert } = next.edit;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.replace(/\n$/, "").length }, effects: setNext.of(null), scrollIntoView: true, userEvent: "input.complete.next" });
  view.focus();
  return true;
}

function onTab(view: EditorView): boolean {
  const next = view.state.field(nextField, false);
  // A list to pick from, or a snippet to fill in, comes first.
  if (!next || completionStatus(view.state) === "active" || hasNextSnippetField(view.state)) return false;
  if (visible(view, next.edit.from)) return apply(view);
  view.dispatch({ selection: { anchor: next.edit.from }, effects: [setAway.of(null), EditorView.scrollIntoView(next.edit.from, { y: "center" })] });
  return true;
}

function dismiss(view: EditorView): boolean {
  if (!view.state.field(nextField, false)) return false;
  view.dispatch({ effects: setNext.of(null) });
  return true;
}

/** Something else is being offered at the cursor. A list whose choice is already typed out doesn't count. */
function offered(state: EditorState): boolean {
  if (showsCompletion(state)) return true;
  if (!completionStatus(state)) return false;
  const pick = selectedCompletion(state)?.label;
  const { head } = state.selection.main;
  return !pick || state.sliceDoc(Math.max(0, head - pick.length), head) !== pick;
}

/** The last edits in each file, for predictions in another one. */
const elsewhere = new Map<string, { at: number; edits: Edited }>();
const drivers = new WeakMap<EditorView, Driver>();

class Driver implements PluginValue {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asking: AbortController | null = null;
  /** The text at the start of each of the last edits. */
  private bursts: Text[] = [];
  private last = { at: 0, line: 0 };
  /** Edited since the last question. */
  private open = false;
  private readonly started = Date.now();
  private onFocus = () => {
    const recent = this.others()[0];
    if (this.open || (recent && recent.at > this.lookedAt)) this.schedule(PAUSE_MS);
  };
  private lookedAt = 0;

  constructor(
    readonly view: EditorView,
    readonly ctx: AutocompleteContext,
  ) {
    drivers.set(view, this);
    view.contentDOM.addEventListener("focus", this.onFocus);
  }

  update(u: ViewUpdate) {
    if (u.docChanged) {
      this.stop();
      const by = u.transactions.map((tr) => tr.annotation(Transaction.userEvent) ?? "").find(Boolean) ?? "";
      if (u.transactions.some((tr) => tr.annotation(fromDisk)) || by === "undo" || by === "redo" || !by) {
        // Not an edit to go on from.
        this.bursts = [];
        this.open = false;
        return;
      }
      const line = u.state.doc.lineAt(u.state.selection.main.head).number;
      const now = Date.now();
      const applied = by === "input.complete.next";
      if (applied || !this.bursts.length || (now - this.last.at > BURST_MS && line !== this.last.line) || Math.abs(line - this.last.line) > 3) this.bursts = [...this.bursts, u.startState.doc].slice(-KEEP_BURSTS);
      this.last = { at: now, line };
      this.open = true;
      this.schedule(applied ? CHAIN_MS : PAUSE_MS);
    } else if (offered(u.state)) {
      // Its place was taken: look again when that is gone.
      if (u.startState.field(nextField, false) && !u.state.field(nextField, false)) this.open = true;
    } else if (this.open && offered(u.startState)) {
      this.schedule(PAUSE_MS / 2);
    } else if (u.selectionSet && this.open) {
      // Done with that line: a good moment to look further.
      if (u.state.doc.lineAt(u.state.selection.main.head).number !== this.last.line) this.schedule(PAUSE_MS / 2);
    }
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.ask(false), ms);
  }

  private stop() {
    clearTimeout(this.timer);
    this.asking?.abort();
    this.asking = null;
  }

  private mine(): Edited | null {
    const { doc } = this.view.state;
    if (!this.bursts.length) return null;
    const hunks = lineHunks(this.bursts[0].toString(), doc.toString());
    return hunks.length && hunks.length <= 12 ? { file: null, hunks, now: doc } : null;
  }

  private others() {
    const path = this.ctx.getPath();
    const now = Date.now();
    return [...elsewhere].filter(([p, e]) => p !== path && now - e.at < ELSEWHERE_MS).map(([, e]) => e).sort((a, b) => b.at - a.at);
  }

  /** Still at the end of a line that is being written: the completion at the cursor is for that. */
  private stillWriting(): boolean {
    const { state } = this.view;
    const line = state.doc.lineAt(state.selection.main.head);
    if (line.number !== this.last.line || state.selection.main.head !== line.to) return false;
    const before = this.bursts[this.bursts.length - 1];
    const was = before && line.number <= before.lines ? before.line(line.number).text : "";
    return line.text.startsWith(was) || !line.text.trim();
  }

  async ask(byHand: boolean): Promise<void> {
    const { view } = this;
    const { state } = view;
    const prefs = this.ctx.getPrefs();
    const why = !hasProviderKey(prefs) ? "Set up a model for autocomplete in Settings → Models first" : null;
    if (byHand && why) return void toast.info(why);
    if (!byHand && (why || !prefs.enabled || prefs.trigger === "manual" || !getFeature("editor.nextEdit") || !view.hasFocus || !state.selection.main.empty || offered(state) || this.stillWriting())) return;
    if (state.readOnly || state.doc.length > MAX_FILE) return;
    const mine = this.mine();
    const others = this.others().slice(0, 2);
    const edits = [...others.map((o) => o.edits).reverse(), ...(mine ? [mine] : [])];
    if (!edits.length) {
      if (byHand) toast.info("Make an edit first: the next one is guessed from it");
      return;
    }
    this.open = false;
    this.lookedAt = Date.now();
    this.stop();
    const asking = new AbortController();
    this.asking = asking;
    const path = this.ctx.getPath();
    const prompt = nextEditPrompt({ doc: state.doc, cursorLine: state.doc.lineAt(state.selection.main.head).number, edits, path });
    let answer: string;
    try {
      answer = await askCompletionModel({ system: NEXT_EDIT_SYSTEM, prompt, maxOutputTokens: 500 }, prefs, asking.signal);
    } catch (e) {
      if (byHand && !asking.signal.aborted) toast.error("Couldn't ask for the next edit", { description: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (asking.signal.aborted || view.state.doc !== state.doc || !view.dom.isConnected) return;
    const next = readNextEdit(answer, state.doc, edits);
    if (!next) {
      if (byHand) toast.info("Nothing follows from the last edits");
      return;
    }
    if (!byHand && offered(view.state)) {
      this.open = true;
      return;
    }
    closeCompletion(view);
    view.dispatch({ effects: setNext.of(next) });
    // Needs the layout, so once it is drawn.
    view.requestMeasure({
      key: this,
      read: () => visible(view, next.from),
      write: (seen) => {
        if (!seen) setTimeout(() => view.state.field(nextField, false)?.edit === next && view.dispatch({ effects: setAway.of(awayHint(view.state, view.state.doc.lineAt(next.from).number)) }), 0);
      },
    });
  }

  destroy() {
    this.stop();
    this.remember();
    this.view.contentDOM.removeEventListener("focus", this.onFocus);
    drivers.delete(this.view);
  }

  /** Leaving this file: what was done here may matter in the next one. */
  remember() {
    const path = this.ctx.getPath();
    const mine = this.last.at > this.started ? this.mine() : null;
    if (path && mine) elsewhere.set(path, { at: this.last.at, edits: { ...mine, file: path } });
  }
}

export function predictNextEdit(view: EditorView): void {
  void drivers.get(view)?.ask(true);
}

export function nextEdit(ctx: AutocompleteContext): Extension {
  return [
    nextField,
    awayField,
    ViewPlugin.define((view) => new Driver(view, ctx), {
      eventHandlers: {
        blur() {
          this.remember();
        },
      },
    }),
    Prec.highest(
      keymap.of([
        { key: "Tab", run: onTab },
        { key: "Escape", run: dismiss },
      ]),
    ),
    EditorView.baseTheme({
      ".cm-next-edit": { display: "flex", alignItems: "flex-end", gap: "10px", width: "fit-content", maxWidth: "100%", padding: "0 4px 0 6px", whiteSpace: "pre-wrap", background: "rgba(34, 197, 94, 0.10)", outline: "1px solid rgba(34, 197, 94, 0.35)", borderRadius: "4px", cursor: "pointer" },
      "span > .cm-next-edit, .cm-line .cm-next-edit": { display: "inline-flex", verticalAlign: "middle", marginLeft: "8px" },
      ".cm-next-gone": { backgroundColor: "rgba(229, 72, 77, 0.22)", textDecoration: "line-through", textDecorationColor: "rgba(229, 72, 77, 0.7)", borderRadius: "2px" },
      ".cm-new-changed": { backgroundColor: "rgba(34, 197, 94, 0.25)", borderRadius: "2px" },
      ".cm-next-edit kbd, .cm-next-away kbd": { fontFamily: "var(--font-sans, system-ui)", fontSize: "10px", lineHeight: "15px", padding: "0 5px", margin: "2px 0", borderRadius: "4px", border: "1px solid var(--border)", background: "var(--popover)", color: "var(--muted-foreground)" },
      ".cm-tooltip.cm-next-away": { padding: "3px 8px 3px 5px", fontFamily: "var(--font-sans, system-ui)", fontSize: "11px", color: "var(--muted-foreground)" },
    }),
  ];
}
