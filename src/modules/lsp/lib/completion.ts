// Completion from a language server. The bundled library's own source drops
// what comes with an item later (the import it needs), inserts the label
// instead of the text meant to be inserted, and asks again on every key.

import type { Completion, CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { ChangeSet, type Extension, type Text } from "@codemirror/state";
import { type EditorView, ViewPlugin } from "@codemirror/view";
import { insertBody } from "@/modules/editor/lib/snippets/insert";
import type { GearLspClient } from "./client";
import type { LspCommand } from "./codeActions";
import { type LspTextEdit, toChanges } from "./workspaceEdit";

type Pos = { line: number; character: number };
type Doc = string | { kind?: string; value: string };
export type LspCompletionItem = {
  label: string;
  labelDetails?: { detail?: string; description?: string };
  kind?: number;
  detail?: string;
  documentation?: Doc;
  sortText?: string;
  filterText?: string;
  preselect?: boolean;
  insertText?: string;
  /** 2 = a snippet, with tab stops. */
  insertTextFormat?: number;
  textEdit?: { newText: string; range?: { start: Pos; end: Pos }; insert?: { start: Pos; end: Pos } };
  additionalTextEdits?: LspTextEdit[];
  command?: LspCommand;
  data?: unknown;
};
export type LspCompletions = LspCompletionItem[] | { isIncomplete?: boolean; items: LspCompletionItem[] } | null;

export const COMPLETION_CAPABILITIES = {
  dynamicRegistration: false,
  contextSupport: true,
  completionItem: {
    snippetSupport: true,
    insertReplaceSupport: true,
    labelDetailsSupport: true,
    documentationFormat: ["markdown", "plaintext"],
    resolveSupport: { properties: ["detail", "documentation", "additionalTextEdits", "command"] },
  },
};

const KINDS = ["", "text", "method", "function", "function", "property", "variable", "class", "interface", "namespace", "property", "constant", "constant", "enum", "keyword", "snippet", "constant", "text", "variable", "text", "constant", "constant", "class", "property", "keyword", "type"];

const offsetOf = (doc: Text, p: Pos) => {
  if (p.line >= doc.lines) return doc.length;
  const line = doc.line(p.line + 1);
  return Math.min(line.from + p.character, line.to);
};
const rangeOf = (i: LspCompletionItem) => i.textEdit?.insert ?? i.textEdit?.range ?? null;

/** Where the words being completed begin, and what each item is matched on from there. */
export function placeItems(items: readonly LspCompletionItem[], doc: Text, pos: number, wordFrom: number): { from: number; texts: string[] } {
  const starts = items.map((i) => {
    const r = rangeOf(i);
    return r ? offsetOf(doc, r.start) : wordFrom;
  });
  // Names can hold more than letters here ("-webkit", "'a", "./file"): then
  // the server's ranges begin before the word, and its texts do too.
  const count = new Map<number, number>();
  for (const s of starts) if (s <= wordFrom) count.set(s, (count.get(s) ?? 0) + 1);
  const from = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? wordFrom;
  const texts = items.map((item, i) => {
    const text = item.filterText ?? item.label;
    // An item reaching further back (".name" to become "?.name") is matched on the rest.
    const lead = starts[i] < from ? doc.sliceString(starts[i], from) : "";
    return lead && text.startsWith(lead) ? text.slice(lead.length) : text;
  });
  return { from: Math.min(from, pos), texts };
}

/** Edits made for `then`, in a document that since had the word at `from` typed on. */
export function carry(edits: readonly LspTextEdit[], then: Text, now: Text, from: number): { from: number; to: number; insert: string }[] {
  const typed = now.length - then.length;
  const at = (n: number) => (n > from ? n + typed : n);
  return toChanges(then.toString(), edits).map((c) => ({ ...c, from: at(c.from), to: at(c.to) }));
}

// Changes made while an answer is awaited, so its edits still land in the right place.
type Track = { changes: ChangeSet };
const tracks = new WeakMap<EditorView, Set<Track>>();
export function follow(view: EditorView) {
  const mine = new Set<Track>();
  tracks.set(view, mine);
  return {
    update(u: { docChanged: boolean; changes: ChangeSet }) {
      if (u.docChanged) for (const t of mine) t.changes = t.changes.compose(u.changes);
    },
    destroy: () => void tracks.delete(view),
  };
}
export const completionTracker: Extension = ViewPlugin.define(follow);

const asText = (d: Doc | undefined) => (typeof d === "string" ? d : (d?.value ?? ""));

function docsOf(detail: string | undefined, documentation: Doc | undefined): HTMLElement | null {
  const text = asText(documentation).trim();
  if (!detail && !text) return null;
  const dom = document.createElement("div");
  dom.className = "documentation";
  const code = (s: string) => {
    const pre = dom.appendChild(document.createElement("pre"));
    pre.appendChild(document.createElement("code")).textContent = s.trimEnd();
  };
  if (detail) code(detail);
  // Fenced code stays code; the rest is read as plain paragraphs.
  text.split(/```[^\n]*\n([\s\S]*?)(?:```|$)/).forEach((part, i) => {
    if (i % 2) return code(part);
    for (const para of part.split(/\n{2,}/)) {
      const plain = para.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/(\*\*|__|`)/g, "").replace(/^#+\s*/gm, "").trim();
      if (plain) dom.appendChild(document.createElement("p")).textContent = plain;
    }
  });
  return dom;
}

export function lspCompletionSource(client: GearLspClient, uri: string): CompletionSource {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const provider = client.ready ? client.capabilities?.completionProvider : undefined;
    if (!provider) return null;
    const { state, pos, explicit } = context;
    const word = context.matchBefore(/[\p{L}\p{N}_$]+/u);
    const line = state.doc.lineAt(pos);
    const before = line.text[pos - line.from - 1];
    const trigger = !explicit && !word && !!before && provider.triggerCharacters?.includes(before);
    if (!explicit && !word && !trigger) return null;
    let answer: LspCompletions;
    try {
      answer = await client.completion({ textDocument: { uri }, position: { line: line.number - 1, character: pos - line.from }, context: trigger ? { triggerKind: 2, triggerCharacter: before } : { triggerKind: 1 } });
    } catch {
      return null;
    }
    const items = Array.isArray(answer) ? answer : (answer?.items ?? []);
    if (!items.length || context.aborted) return null;
    const asked = state.doc;
    const { from, texts } = placeItems(items, asked, pos, word?.from ?? pos);

    const resolved = new Map<LspCompletionItem, Promise<{ item: LspCompletionItem; doc: Text }>>();
    const resolve = (item: LspCompletionItem, doc: Text) => {
      let r = resolved.get(item);
      if (!r) {
        r = (provider.resolveProvider ? client.completionResolve(item).then((full) => ({ ...item, ...full }), () => item) : Promise.resolve(item)).then((full) => ({ item: full, doc }));
        resolved.set(item, r);
      }
      return r;
    };

    const options = items.map((item, i): Completion => {
      const { labelDetails: more } = item;
      return {
        label: texts[i],
        ...(texts[i] === item.label ? {} : { displayLabel: item.label }),
        detail: [more?.detail?.trim(), more?.description ?? (more ? undefined : item.detail)].filter(Boolean).join("  ") || undefined,
        type: KINDS[item.kind ?? 0] || undefined,
        sortText: item.sortText,
        boost: item.preselect ? 10 : undefined,
        info: async (c) => {
          void c;
          const { item: full } = await resolve(item, asked);
          return docsOf(full.detail, full.documentation);
        },
        apply: (view, _c, start, end) => {
          const doc = view.state.doc;
          // Asked before the text goes in: the server still has the file as it was.
          const rest = item.additionalTextEdits?.length ? null : resolve(item, doc);
          const typed = doc.length - asked.length;
          const r = rangeOf(item);
          const at = r ? offsetOf(asked, r.start) : start;
          const to = r ? Math.max(end, offsetOf(asked, r.end) + (offsetOf(asked, r.end) >= pos ? typed : 0)) : end;
          const text = item.textEdit?.newText ?? item.insertText ?? item.label;
          const extra = item.additionalTextEdits?.length ? carry(item.additionalTextEdits, asked, doc, start) : [];
          const track: Track = { changes: ChangeSet.empty(doc.length) };
          tracks.get(view)?.add(track);
          if (item.insertTextFormat === 2) {
            insertBody(view, text, {}, at, to);
            if (extra.length) view.dispatch({ changes: ChangeSet.of(extra, doc.length).map(track.changes), userEvent: "input.complete" });
          } else {
            const changes = view.state.changes([...extra, { from: at, to, insert: text }]);
            view.dispatch({ changes, selection: { anchor: changes.mapPos(to, 1) }, scrollIntoView: true, userEvent: "input.complete" });
          }
          const finish = async () => {
            const full = rest ? await rest : null;
            const more = full?.item.additionalTextEdits ?? [];
            if (more.length && view.dom.isConnected && tracks.get(view)?.has(track)) view.dispatch({ changes: ChangeSet.of(carry(more, full!.doc, doc, start), doc.length).map(track.changes), userEvent: "input.complete" });
            // Names for the editor itself ("show parameter hints") aren't the server's to run.
            const command = full?.item.command ?? item.command;
            if (command && client.runs(command.command)) await client.executeCommand(command);
          };
          void finish()
            .catch((e) => console.warn("[lsp] completion", e))
            .finally(() => tracks.get(view)?.delete(track));
        },
      };
    });
    const incomplete = !Array.isArray(answer) && answer?.isIncomplete;
    return { from, options, validFor: incomplete ? undefined : /^[\p{L}\p{N}_$]*$/u };
  };
}
