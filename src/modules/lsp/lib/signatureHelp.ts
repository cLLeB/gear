// The parameters of the call being typed, above the cursor, with the current
// one marked: on "(" and ",", or any time with Ctrl+Shift+Space.

import { type Extension, Prec, StateEffect, StateField } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { GearLspClient } from "./client";

export type LspSignature = {
  label: string;
  documentation?: string | { value: string };
  parameters?: { label: string | [number, number]; documentation?: string | { value: string } }[];
  activeParameter?: number | null;
};
export type LspSignatureHelp = { signatures: LspSignature[]; activeSignature?: number | null; activeParameter?: number | null };

const docText = (d: string | { value: string } | undefined) => (typeof d === "string" ? d : (d?.value ?? "")).trim();

/** Where the current parameter sits in the signature's text. */
export function activeRange(sig: LspSignature, active: number): [number, number] | null {
  const p = sig.parameters?.[active];
  if (!p) return null;
  if (Array.isArray(p.label)) return p.label;
  // By name: skip the function's own name, and match whole words.
  let from = Math.max(0, sig.label.indexOf("("));
  for (let i = 0; i <= active; i++) {
    const l = sig.parameters?.[i].label;
    if (typeof l !== "string") return null;
    const at = sig.label.indexOf(l, from);
    if (at < 0) return null;
    if (i === active) return [at, at + l.length];
    from = at + l.length;
  }
  return null;
}

type Shown = { help: LspSignatureHelp; index: number; pos: number };
const setHelp = StateEffect.define<Shown | null>();

function render(view: EditorView, s: Shown): HTMLElement {
  const dom = document.createElement("div");
  dom.className = "cm-lsp-signature";
  const sig = s.help.signatures[s.index];
  const active = sig.activeParameter ?? s.help.activeParameter ?? 0;
  const code = dom.appendChild(document.createElement("div"));
  code.className = "cm-lsp-signature-code";
  const r = activeRange(sig, active);
  if (r) {
    code.append(sig.label.slice(0, r[0]));
    const b = code.appendChild(document.createElement("b"));
    b.textContent = sig.label.slice(...r);
    code.append(sig.label.slice(r[1]));
  } else code.textContent = sig.label;
  const n = s.help.signatures.length;
  if (n > 1) {
    const more = dom.appendChild(document.createElement("button"));
    more.type = "button";
    more.className = "cm-lsp-signature-more";
    more.textContent = `${s.index + 1} of ${n}`;
    more.title = "Show the next form (Alt+↓)";
    more.onmousedown = (e) => {
      e.preventDefault();
      step(view, 1);
    };
  }
  const about = docText(sig.parameters?.[active]?.documentation) || docText(sig.documentation).split(/\n\s*\n/)[0];
  if (about) {
    const p = dom.appendChild(document.createElement("div"));
    p.className = "cm-lsp-signature-doc";
    p.textContent = about.length > 280 ? `${about.slice(0, 279)}…` : about;
  }
  return dom;
}

const helpField = StateField.define<Shown | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setHelp)) return e.value;
    return v && tr.docChanged ? { ...v, pos: tr.changes.mapPos(v.pos) } : v;
  },
  provide: (f) =>
    showTooltip.from(f, (s): Tooltip | null => (s ? { pos: s.pos, above: true, create: (view) => ({ dom: render(view, s) }) } : null)),
});

function step(view: EditorView, by: number): boolean {
  const s = view.state.field(helpField, false);
  if (!s || s.help.signatures.length < 2) return false;
  const n = s.help.signatures.length;
  view.dispatch({ effects: setHelp.of({ ...s, index: (s.index + by + n) % n }) });
  return true;
}

export function lspSignatureHelp(client: GearLspClient, uri: string): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | null = null;
      asked = 0;
      constructor(readonly view: EditorView) {}
      update(u: ViewUpdate) {
        if (u.view.state.readOnly) return;
        const open = u.state.field(helpField) !== null;
        let typed = "";
        if (u.docChanged && u.transactions.some((t) => t.isUserEvent("input"))) u.changes.iterChanges((_a, _b, _c, _d, text) => (typed += text.toString()));
        const triggers = client.capabilities?.signatureHelpProvider?.triggerCharacters ?? ["(", ","];
        // Auto-closed brackets arrive as "()", accepted completions as words.
        if (typed && typed.length <= 2 && triggers.some((c) => typed.includes(c))) this.ask();
        else if (open && (u.docChanged || u.selectionSet)) this.ask();
        if (open && u.focusChanged && !u.view.hasFocus) this.close();
      }
      close() {
        this.asked++;
        // Not from inside an update.
        queueMicrotask(() => this.view.dom.isConnected && this.view.dispatch({ effects: setHelp.of(null) }));
      }
      ask() {
        if (!client.ready || !client.capabilities?.signatureHelpProvider) return;
        if (this.timer) clearTimeout(this.timer);
        const id = ++this.asked;
        this.timer = setTimeout(async () => {
          const { state } = this.view;
          const pos = state.selection.main.head;
          const line = state.doc.lineAt(pos);
          const help = await client.signatureHelp({ textDocument: { uri }, position: { line: line.number - 1, character: pos - line.from } }).catch(() => null);
          if (id !== this.asked || !this.view.dom.isConnected) return;
          const was = this.view.state.field(helpField);
          if (!help?.signatures?.length) {
            if (was) this.view.dispatch({ effects: setHelp.of(null) });
            return;
          }
          // The form the user stepped to stays, while it is the same call.
          const same = was && was.help.signatures.length === help.signatures.length && was.help.signatures[0].label === help.signatures[0].label && was.help.activeSignature === help.activeSignature;
          const index = same ? was.index : Math.min(help.activeSignature ?? 0, help.signatures.length - 1);
          this.view.dispatch({ effects: setHelp.of({ help, index, pos }) });
        }, 60);
      }
      destroy() {
        this.asked++;
        if (this.timer) clearTimeout(this.timer);
      }
    },
  );
  return [
    helpField,
    plugin,
    // Above "move line", which owns Alt+arrows when no hint with several forms shows.
    Prec.high(keymap.of([
      { key: "Mod-Shift-Space", preventDefault: true, run: (v) => (v.plugin(plugin)?.ask(), true) },
      { key: "Alt-ArrowDown", run: (v) => step(v, 1) },
      { key: "Alt-ArrowUp", run: (v) => step(v, -1) },
      {
        key: "Escape",
        run: (v) => {
          if (!v.state.field(helpField)) return false;
          v.plugin(plugin)?.close();
          return true;
        },
      },
    ])),
    EditorView.baseTheme({
      ".cm-tooltip.cm-lsp-signature": { maxWidth: "36rem", padding: "5px 9px", borderRadius: "8px", fontSize: "12px", lineHeight: "1.5" },
      ".cm-lsp-signature-code": { fontFamily: "inherit", whiteSpace: "pre-wrap", opacity: "0.85" },
      ".cm-lsp-signature-code b": { color: "var(--primary)", fontWeight: "600" },
      ".cm-lsp-signature-more": { fontSize: "10.5px", opacity: "0.7", cursor: "pointer" },
      ".cm-lsp-signature-doc": { marginTop: "3px", fontSize: "11.5px", opacity: "0.75", whiteSpace: "pre-wrap" },
    }),
  ];
}
