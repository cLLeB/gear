// A look at another place without leaving this one: the code around a
// definition, or every use of a name, in a box under the line.

import { EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, highlightActiveLine, keymap, lineNumbers, WidgetType } from "@codemirror/view";
import { native } from "@/modules/ai/lib/native";
import { openTogether } from "@/modules/multi/store";
import { editorViewForPath } from "@/modules/editor/lib/activeEditor";
import { chromeTheme } from "@/modules/editor/lib/chromeTheme";
import { resolveLanguage } from "@/modules/editor/lib/languageResolver";
import { EDITOR_THEME_EXT, resolveEditorTheme } from "@/modules/editor/lib/themes";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { fileUriToPath, uriKey } from "./uri";

type Pos = { line: number; character: number };
export type Place = { uri: string; range: { start: Pos; end: Pos } };

/** Servers answer with one place, many, or links to them. */
export function placesOf(answer: unknown): Place[] {
  const list = (Array.isArray(answer) ? answer : answer ? [answer] : []) as { uri?: string; range?: Place["range"]; targetUri?: string; targetRange?: Place["range"]; targetSelectionRange?: Place["range"] }[];
  const seen = new Set<string>();
  return list.flatMap((l) => {
    const uri = l.uri ?? l.targetUri;
    const range = l.range ?? l.targetSelectionRange ?? l.targetRange;
    if (!uri || !range) return [];
    const key = `${uriKey(uri)}:${range.start.line}:${range.start.character}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ uri, range: { start: range.start, end: range.end ?? range.start } }];
  });
}

export type PeekFile = { path: string; places: Place[] };
/** Per file, the one being read first, then by path; places from top to bottom. */
export function groupPlaces(places: readonly Place[], here: string): PeekFile[] {
  const files = new Map<string, PeekFile>();
  for (const p of places) {
    const path = fileUriToPath(p.uri);
    if (path === null) continue;
    const k = uriKey(p.uri);
    const f = files.get(k);
    if (f) f.places.push(p);
    else files.set(k, { path, places: [p] });
  }
  for (const f of files.values()) f.places.sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character);
  const first = uriKey(here);
  return [...files].sort(([a, x], [b, y]) => (a === first ? -1 : b === first ? 1 : x.path.localeCompare(y.path))).map(([, f]) => f);
}

/** As the server gave it; it wants all of it back. */
export type CallItem = { name: string; detail?: string; uri: string; range: Place["range"]; selectionRange: Place["range"]; [more: string]: unknown };
export type CallNode = { item: CallItem; place: Place; times: number; open?: boolean; children?: CallNode[] };

/** Callers point at the call; what is called points at itself. */
export function callNodes(answer: unknown, direction: "callers" | "calls"): CallNode[] {
  const list = (Array.isArray(answer) ? answer : []) as { from?: CallItem; to?: CallItem; fromRanges?: Place["range"][] }[];
  return list.flatMap(({ from, to, fromRanges = [] }) => {
    const item = direction === "callers" ? from : to;
    // Built-in functions (console.log, map) are not what is being looked for.
    if (!item || (direction === "calls" && /[/\\]node_modules[/\\]typescript[/\\]lib[/\\]/.test(decodeURIComponent(item.uri)))) return [];
    const range = (direction === "callers" && fromRanges[0]) || item.selectionRange;
    return [{ item, place: { uri: item.uri, range }, times: fromRanges.length }];
  });
}

type Calls = { roots: CallNode[]; more: (n: CallNode) => Promise<CallNode[]> };
type Spec = { calls?: Calls; at: number; title: string; files: PeekFile[]; start: Place; root: string; onOpen: (p: Place) => void };

const setPeek = StateEffect.define<Spec | null>();

const close = (view: EditorView) => {
  view.dispatch({ effects: setPeek.of(null) });
  view.focus();
};

const mark = StateEffect.define<{ from: number; to: number }>();
const markField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(mark)) return e.value.to > e.value.from ? Decoration.set(Decoration.mark({ class: "cm-peek-target" }).range(e.value.from, e.value.to)) : Decoration.none;
    return v.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) => {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

const textOf = async (path: string): Promise<string | null> => {
  const open = editorViewForPath(path)?.state.doc.toString();
  if (open !== undefined) return open;
  const r = await native.readFile(path).catch(() => null);
  return r?.kind === "text" ? r.content.replace(/\r\n?/g, "\n") : null;
};

class PeekBox extends WidgetType {
  constructor(readonly spec: Spec) {
    super();
  }
  eq(o: PeekBox) {
    return o.spec === this.spec;
  }
  get estimatedHeight() {
    return 300;
  }
  ignoreEvent() {
    return true;
  }
  destroy(dom: HTMLElement) {
    (dom as HTMLElement & { stop?: () => void }).stop?.();
  }
  toDOM(outer: EditorView) {
    const { files, title, root, onOpen, start, calls } = this.spec;
    let all = files.flatMap((f) => f.places.map((place) => ({ place, path: f.path })));
    const dom = el("div", "cm-peek") as HTMLDivElement & { stop?: () => void };
    dom.contentEditable = "false";
    const relative = (p: string) => (p.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? p.slice(root.length + 1) : p);

    const head = dom.appendChild(el("div", "cm-peek-head"));
    const name = head.appendChild(el("button", "cm-peek-name"));
    name.type = "button";
    name.title = "Open here (Enter)";
    head.appendChild(el("span", "cm-peek-title", all.length > 1 && !calls ? `${title}: ${all.length} in ${files.length === 1 ? "this file" : `${files.length} files`}` : title));
    if (all.length > 1 && !calls) {
      const edit = head.appendChild(el("button", "cm-peek-close", "Edit all"));
      edit.type = "button";
      edit.title = "Edit these places together in one tab";
      edit.onclick = () => {
        close(outer);
        openTogether(title, all.map((a) => ({ path: a.path, line: a.place.range.start.line + 1, endLine: a.place.range.end.line + 1 })));
      };
    }
    const x = head.appendChild(el("button", "cm-peek-close", "✕"));
    x.type = "button";
    x.title = "Close (Esc)";
    x.onclick = () => close(outer);

    const body = dom.appendChild(el("div", "cm-peek-body"));
    const code = body.appendChild(el("div", "cm-peek-code"));
    const { editorTheme } = usePreferencesStore.getState();
    const mode = document.documentElement.classList.contains("dark") ? "dark" : "light";
    const base: Extension[] = [EditorState.readOnly.of(true), EditorView.editable.of(false), lineNumbers(), highlightActiveLine(), markField, chromeTheme(), EDITOR_THEME_EXT[resolveEditorTheme(editorTheme, mode)] ?? EDITOR_THEME_EXT.atomone];
    const inner = new EditorView({ parent: code });

    let active = Math.max(0, all.findIndex((a) => a.place === start));
    let rows: HTMLElement[] = [];
    let shown = "";
    let turn = 0;
    const show = async (i: number) => {
      active = i;
      rows.forEach((r, n) => r.setAttribute("aria-selected", String(n === i)));
      rows[i]?.scrollIntoView?.({ block: "nearest" });
      const { path, place } = all[i];
      const mine = ++turn;
      name.replaceChildren(el("b", "", path.split("/").pop() ?? path), document.createTextNode(` ${relative(path).split("/").slice(0, -1).join("/")}`));
      if (shown !== path) {
        const [text, lang] = await Promise.all([textOf(path), resolveLanguage(path).catch(() => null)]);
        if (mine !== turn) return;
        inner.setState(EditorState.create({ doc: text ?? "This file can't be shown here.", extensions: lang ? [...base, lang] : base }));
        shown = path;
      }
      const at = (p: Pos) => {
        const line = inner.state.doc.line(Math.min(p.line + 1, inner.state.doc.lines));
        return Math.min(line.from + p.character, line.to);
      };
      const from = at(place.range.start);
      inner.dispatch({ selection: { anchor: from }, effects: [mark.of({ from, to: Math.max(from, at(place.range.end)) }), EditorView.scrollIntoView(from, { y: "center" })] });
    };
    const open = (i: number) => {
      const { place } = all[i];
      close(outer);
      onOpen(place);
    };
    name.onclick = () => open(active);

    let turnNode: (i: number, open: boolean) => void = () => {};
    if (calls) {
      const list = body.appendChild(el("div", "cm-peek-list"));
      list.setAttribute("role", "tree");
      let nodes: { node: CallNode; depth: number; chain: Set<string> }[] = [];
      const id = (n: CallNode) => `${uriKey(n.item.uri)}:${n.item.selectionRange.start.line}:${n.item.selectionRange.start.character}`;
      const draw = () => {
        nodes = [];
        const walk = (ns: CallNode[], depth: number, chain: Set<string>) => {
          for (const node of ns) {
            nodes.push({ node, depth, chain });
            if (node.open && node.children) walk(node.children, depth + 1, new Set(chain).add(id(node)));
          }
        };
        walk(calls.roots, 0, new Set());
        all = nodes.map(({ node }) => ({ place: node.place, path: fileUriToPath(node.place.uri) ?? node.place.uri }));
        rows = nodes.map(({ node, depth, chain }, i) => {
          const row = el("div", "cm-peek-row cm-peek-call");
          row.setAttribute("role", "treeitem");
          row.setAttribute("aria-level", String(depth + 1));
          row.style.paddingLeft = `${6 + depth * 14}px`;
          // Going round in a circle: it is further up already.
          const loops = chain.has(id(node));
          const arrow = row.appendChild(el("button", "cm-peek-arrow", loops ? "↺" : node.children?.length === 0 ? "" : node.open ? "▾" : "▸"));
          arrow.type = "button";
          arrow.tabIndex = -1;
          arrow.title = loops ? "Already shown above" : "";
          arrow.onclick = (e) => {
            e.stopPropagation();
            turnNode(i, !node.open);
          };
          row.append(el("b", "", node.item.name), el("span", "", `${all[i].path.split("/").pop()}:${node.place.range.start.line + 1}${node.times > 1 ? ` ×${node.times}` : ""}`));
          row.setAttribute("aria-selected", String(i === active));
          row.onclick = () => void show(i);
          row.ondblclick = () => open(i);
          return row;
        });
        list.replaceChildren(...rows);
      };
      turnNode = (i, opening) => {
        const { node, chain } = nodes[i];
        const redraw = () => {
          const at = nodes[active]?.node;
          draw();
          const now = nodes.findIndex((n) => n.node === at);
          void show(now < 0 ? i : now);
        };
        if (!opening) {
          if (node.open) {
            node.open = false;
            redraw();
          } else {
            const { depth } = nodes[i];
            let up = i;
            while (up > 0 && nodes[up].depth >= depth) up--;
            if (nodes[up].depth < depth) void show(up);
          }
          return;
        }
        if (chain.has(id(node)) || node.open) return;
        node.open = true;
        if (node.children) return redraw();
        calls.more(node).then(
          (more) => {
            node.children = more;
            redraw();
          },
          () => {
            node.open = false;
          },
        );
      };
      active = 0;
      draw();
    } else if (all.length > 1) {
      const list = body.appendChild(el("div", "cm-peek-list"));
      list.setAttribute("role", "listbox");
      let n = 0;
      for (const f of files) {
        const h = list.appendChild(el("div", "cm-peek-file"));
        h.append(el("b", "", f.path.split("/").pop()), el("span", "", relative(f.path).split("/").slice(0, -1).join("/")), el("i", "", String(f.places.length)));
        const mineRows = f.places.map((p) => {
          const i = n++;
          const row = list.appendChild(el("div", "cm-peek-row", `line ${p.range.start.line + 1}`));
          row.setAttribute("role", "option");
          row.onclick = () => void show(i);
          row.ondblclick = () => open(i);
          rows.push(row);
          return row;
        });
        // The lines themselves, once the file is read.
        void textOf(f.path).then((text) => {
          const lines = text?.split("\n");
          f.places.forEach((p, k) => {
            const line = lines?.[p.range.start.line];
            if (line === undefined) return;
            const a = p.range.start.character;
            const b = p.range.end.line === p.range.start.line ? p.range.end.character : line.length;
            const lead = line.slice(0, a).trimStart();
            mineRows[k].replaceChildren(document.createTextNode(lead.length > 40 ? `…${lead.slice(-40)}` : lead), el("mark", "", line.slice(a, b)), document.createTextNode(line.slice(b, b + 120)));
          });
        });
      }
    }

    dom.tabIndex = -1;
    dom.onkeydown = (e) => {
      const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (e.key === "Escape") close(outer);
      else if (e.key === "Enter") open(active);
      else if (calls && (e.key === "ArrowRight" || e.key === "ArrowLeft")) turnNode(active, e.key === "ArrowRight");
      else if (by && all.length > 1) void show((active + by + all.length) % all.length);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    // As wide as what is in view, not as the longest line of the file.
    const fit = () => {
      const gutters = outer.dom.querySelector<HTMLElement>(".cm-gutters")?.offsetWidth ?? 0;
      dom.style.left = `${gutters}px`;
      dom.style.width = `${Math.max(240, outer.scrollDOM.clientWidth - gutters - 12)}px`;
    };
    const resized = new ResizeObserver(fit);
    resized.observe(outer.scrollDOM);
    fit();
    dom.stop = () => {
      resized.disconnect();
      inner.destroy();
    };
    void show(active);
    setTimeout(() => dom.focus({ preventScroll: true }), 0);
    return dom;
  }
}

const peekField = StateField.define<{ spec: Spec; deco: DecorationSet } | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects)
      if (e.is(setPeek)) {
        if (!e.value) return null;
        const end = tr.state.doc.lineAt(Math.min(e.value.at, tr.state.doc.length)).to;
        return { spec: e.value, deco: Decoration.set(Decoration.widget({ widget: new PeekBox(e.value), block: true, side: 1 }).range(end)) };
      }
    return v && tr.docChanged ? { ...v, deco: v.deco.map(tr.changes) } : v;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v?.deco ?? Decoration.none),
});

export function openPeek(view: EditorView, spec: Omit<Spec, "files" | "start"> & { places: Place[]; here: string }): void {
  const files = groupPlaces(spec.places, spec.here);
  if (!files.length) return;
  // Start on the first place that isn't the one the question came from.
  const line = view.state.doc.lineAt(spec.at).number - 1;
  const all = files.flatMap((f) => f.places);
  const start = all.find((p) => uriKey(p.uri) !== uriKey(spec.here) || p.range.start.line !== line) ?? all[0];
  view.dispatch({ effects: setPeek.of({ at: spec.at, title: spec.title, root: spec.root, onOpen: spec.onOpen, files, start: spec.calls ? spec.calls.roots[0].place : start, calls: spec.calls }) });
}

/** Closes the box if it is open. */
function closePeek(view: EditorView): boolean {
  if (!view.state.field(peekField, false)) return false;
  close(view);
  return true;
}

export const peek: Extension = [
  peekField,
  keymap.of([{ key: "Escape", run: closePeek }]),
  EditorView.theme({
    ".cm-peek": { position: "sticky", boxSizing: "border-box", borderTop: "1px solid var(--primary)", borderBottom: "1px solid var(--primary)", background: "var(--popover)", color: "var(--popover-foreground)", outline: "none", margin: "2px 0", whiteSpace: "normal", cursor: "default" },
    ".cm-peek-head": { display: "flex", alignItems: "center", gap: "10px", padding: "3px 8px 3px 12px", fontFamily: "var(--font-sans, system-ui)", fontSize: "11.5px", borderBottom: "1px solid var(--border)" },
    ".cm-peek-name": { font: "inherit", background: "none", border: "0", padding: "0", color: "var(--muted-foreground)", cursor: "pointer", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    ".cm-peek-name b": { color: "var(--foreground)", fontWeight: "600" },
    ".cm-peek-name:hover b": { textDecoration: "underline" },
    ".cm-peek-title": { color: "var(--muted-foreground)", marginLeft: "auto", whiteSpace: "nowrap" },
    ".cm-peek-close": { font: "inherit", background: "none", border: "0", color: "var(--muted-foreground)", cursor: "pointer", borderRadius: "4px", padding: "1px 6px" },
    ".cm-peek-close:hover": { background: "var(--muted)", color: "var(--foreground)" },
    ".cm-peek-body": { display: "flex", height: "270px" },
    ".cm-peek-code": { flex: "1 1 0", minWidth: "0", overflow: "hidden", "& > .cm-editor": { height: "100%", padding: "0 !important", backgroundColor: "transparent !important" }, "& .cm-scroller": { overflow: "auto", color: "var(--foreground)" }, "& .cm-gutters": { backgroundColor: "transparent !important" } },
    ".cm-peek-target": { backgroundColor: "color-mix(in srgb, var(--primary) 30%, transparent)", borderRadius: "2px" },
    ".cm-peek-list": { flex: "0 0 34%", maxWidth: "440px", overflowY: "auto", borderLeft: "1px solid var(--border)", padding: "4px", fontSize: "11.5px" },
    ".cm-peek-file": { display: "flex", gap: "6px", alignItems: "baseline", padding: "4px 6px 2px", fontFamily: "var(--font-sans, system-ui)", "& span": { color: "var(--muted-foreground)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, "& i": { marginLeft: "auto", fontStyle: "normal", color: "var(--muted-foreground)" } },
    ".cm-peek-row": { padding: "1px 6px 1px 14px", borderRadius: "4px", cursor: "pointer", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "pre", "& mark": { background: "color-mix(in srgb, var(--primary) 28%, transparent)", color: "inherit", borderRadius: "2px" } },
    ".cm-peek-call": { display: "flex", gap: "6px", alignItems: "baseline", fontFamily: "var(--font-sans, system-ui)", "& b": { fontWeight: "500" }, "& span": { color: "var(--muted-foreground)", overflow: "hidden", textOverflow: "ellipsis" } },
    ".cm-peek-arrow": { font: "inherit", background: "none", border: "0", padding: "0", width: "12px", flex: "0 0 12px", color: "var(--muted-foreground)", cursor: "pointer" },
    ".cm-peek-row:hover": { background: "color-mix(in srgb, var(--muted) 60%, transparent)" },
    '.cm-peek-row[aria-selected="true"]': { background: "var(--accent)", color: "var(--accent-foreground)" },
  }),
];
