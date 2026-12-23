// "3 usages" at the end of the line where a function, class or type begins.
// Counted by the language server for what is on screen, a few at a time.

import type { Extension, Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, type PluginValue, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { getFeature } from "@/modules/settings/useFeature";
import type { GearLspClient } from "./client";
import { type Place, placesOf } from "./peek";
import { uriKey } from "./uri";

type Pos = { line: number; character: number };
type Range = { start: Pos; end: Pos };
export type LspSymbol = { name: string; kind: number; range?: Range; selectionRange?: Range; location?: { uri: string; range: Range }; children?: LspSymbol[] };
export type Counted = { name: string; at: Pos };

// Class, method, enum, interface, function, struct, trait-like.
const COUNTED = new Set([5, 6, 10, 11, 12, 23]);
const HOLDS = new Set([2, 3, 4, 5, 11, 19, 23]);
const VALUE = new Set([13, 14]);

/** What gets a count: declarations a reader may want to know the users of. */
export function countedSymbols(symbols: readonly LspSymbol[], doc: Text): Counted[] {
  const out = new Map<number, Counted>();
  const visit = (list: readonly LspSymbol[]) => {
    for (const s of list) {
      const range = s.selectionRange ?? s.location?.range ?? s.range;
      if (!range || range.start.line >= doc.lines) continue;
      const line = doc.line(range.start.line + 1).text;
      const functionValue = VALUE.has(s.kind) && /=>|\bfunction\b|\b(?:memo|forwardRef)\s*\(/.test(line);
      if ((COUNTED.has(s.kind) || functionValue) && /^[\w$#~]+$/.test(s.name)) {
        // Older servers give the whole declaration, not its name.
        let character = range.start.character;
        if (!line.startsWith(s.name, character)) {
          const m = new RegExp(`(?<![\\w$])${s.name.replace(/\$/g, "\\$")}(?![\\w$])`).exec(line.slice(character));
          if (!m) continue;
          character += m.index;
        }
        if (!out.has(range.start.line)) out.set(range.start.line, { name: s.name, at: { line: range.start.line, character } });
      }
      if (s.children && HOLDS.has(s.kind)) visit(s.children);
    }
  };
  visit(symbols);
  return [...out.values()].sort((a, b) => a.at.line - b.at.line);
}

/** Uses, without the declaration itself (some servers list it whatever they are asked). */
export function usesOf(answer: unknown, uri: string, at: Pos): Place[] {
  const here = uriKey(uri);
  return placesOf(answer).filter((p) => !(p.range.start.line === at.line && p.range.start.character === at.character && uriKey(p.uri) === here));
}

export const usageLabel = (n: number) => (n === 0 ? "no usages" : n === 1 ? "1 usage" : `${n} usages`);

class CountWidget extends WidgetType {
  constructor(
    readonly count: number,
    readonly show: (view: EditorView, pos: number) => void,
  ) {
    super();
  }
  eq(o: CountWidget) {
    return o.count === this.count;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-usages";
    const button = el.appendChild(document.createElement("span"));
    button.textContent = usageLabel(this.count);
    if (this.count) {
      button.className = "cm-usages-link";
      button.title = "Show where it is used";
      button.onmousedown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        this.show(view, view.posAtDOM(el));
      };
    }
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

const TYPING_MS = 1500;
const SCROLL_MS = 250;
const RETRY_MS = [1000, 2000, 5000, 10_000, 20_000];
const AT_ONCE = 3;
const MAX_LINES = 20_000;

type Known = { name: string; pos: number; count: number | null };

export function lspUsageCounts(opts: { client: GearLspClient; documentUri: string; show: (view: EditorView, pos: number) => void }): Extension {
  const { client, documentUri } = opts;
  class Counts implements PluginValue {
    decorations: DecorationSet = Decoration.none;
    private known: Known[] = [];
    private listedFor: Text | null = null;
    /** Counted since the last change. */
    private fresh = new Set<Known>();
    private timer: ReturnType<typeof setTimeout> | undefined;
    private on = getFeature("editor.usageCounts");
    private run = 0;
    private retries = 0;
    private off: () => void;
    // Something else may have been edited while this editor was in the back.
    private onFocus = () => {
      this.fresh.clear();
      this.schedule(SCROLL_MS);
    };

    constructor(readonly view: EditorView) {
      this.off = usePreferencesStore.subscribe(() => {
        if (getFeature("editor.usageCounts") !== this.on) queueMicrotask(() => view.dispatch({}));
      });
      view.contentDOM.addEventListener("focus", this.onFocus);
      this.schedule(SCROLL_MS);
    }

    update(u: ViewUpdate) {
      const on = getFeature("editor.usageCounts");
      if (on !== this.on) {
        this.on = on;
        if (!on) this.decorations = Decoration.none;
        this.fresh.clear();
        this.schedule(0);
        return;
      }
      if (u.docChanged) {
        this.decorations = this.decorations.map(u.changes);
        for (const k of this.known) k.pos = u.changes.mapPos(k.pos, 1);
        this.fresh.clear();
        this.schedule(TYPING_MS);
      } else if (u.viewportChanged) this.schedule(SCROLL_MS);
    }

    private schedule(ms: number) {
      clearTimeout(this.timer);
      this.run++;
      if (this.on) this.timer = setTimeout(() => void this.count().catch(() => {}), ms);
    }

    private again() {
      if (this.retries < RETRY_MS.length) this.schedule(RETRY_MS[this.retries++]);
    }

    private draw() {
      const { doc } = this.view.state;
      const marks = new Map<number, Known>();
      for (const k of this.known) if (k.count !== null && k.pos <= doc.length) marks.set(doc.lineAt(k.pos).to, k);
      this.decorations = Decoration.set(
        [...marks].map(([to, k]) => Decoration.widget({ widget: new CountWidget(k.count ?? 0, (view) => opts.show(view, k.pos)), side: 1 }).range(to)),
        true,
      );
      this.view.dispatch({});
    }

    private async count() {
      if (!client.ready) return this.again();
      const caps = client.capabilities as { documentSymbolProvider?: unknown; referencesProvider?: unknown } | undefined;
      const { view } = this;
      const { doc } = view.state;
      if (!caps?.documentSymbolProvider || !caps.referencesProvider || doc.lines > MAX_LINES) return;
      const run = this.run;
      const stale = () => run !== this.run || view.state.doc !== doc || !view.dom.isConnected;
      if (this.listedFor !== doc) {
        const symbols = countedSymbols((await client.documentSymbols(documentUri)) ?? [], doc);
        if (stale()) return;
        const before = this.known;
        this.known = symbols.map(({ name, at }) => {
          const pos = Math.min(doc.line(at.line + 1).from + at.character, doc.length);
          // The number it had, until there is a new one.
          return { name, pos, count: before.find((k) => k.name === name && k.pos === pos)?.count ?? null };
        });
        this.listedFor = doc;
        this.draw();
      }
      const { from, to } = view.viewport;
      const todo = this.known.filter((k) => !this.fresh.has(k) && k.pos >= from && k.pos <= to);
      let failed = false;
      const work = async () => {
        for (let k = todo.shift(); k && !stale(); k = todo.shift()) {
          const line = doc.lineAt(k.pos);
          const at = { line: line.number - 1, character: k.pos - line.from };
          const answer = await client.referencesTo(documentUri, at).catch(() => undefined);
          if (stale()) return;
          if (answer === undefined) {
            failed = true;
            continue;
          }
          k.count = usesOf(answer, documentUri, at).length;
          this.fresh.add(k);
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, work));
      if (stale()) return;
      this.draw();
      // Still reading the project, as a server does at first: the numbers may grow.
      if (failed || this.retries < 2) {
        this.fresh.clear();
        this.again();
      }
    }

    destroy() {
      clearTimeout(this.timer);
      this.run++;
      this.off();
      this.view.contentDOM.removeEventListener("focus", this.onFocus);
    }
  }
  return [
    ViewPlugin.fromClass(Counts, { decorations: (v) => v.decorations }),
    EditorView.baseTheme({
      ".cm-usages": { paddingLeft: "1.6em", fontFamily: "var(--font-sans, system-ui)", fontSize: "0.82em", color: "var(--muted-foreground)", opacity: "0.65", userSelect: "none" },
      ".cm-usages-link": { cursor: "pointer" },
      ".cm-usages-link:hover": { color: "var(--primary)", textDecoration: "underline" },
    }),
  ];
}
