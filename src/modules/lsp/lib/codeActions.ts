// The language server's fixes and refactorings, offered under Ctrl+.

import type { Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { toast } from "sonner";
import { type FixItem, fixSource } from "@/modules/editor/lib/quickFix";
import type { GearLspClient, LspRawDiagnostic } from "./client";
import { applyWorkspaceEdit } from "./workspaceEdit";

export type LspCommand = { title: string; command: string; arguments?: unknown[] };
export type LspCodeAction = {
  title: string;
  kind?: string;
  isPreferred?: boolean;
  disabled?: { reason: string };
  edit?: unknown;
  command?: LspCommand | string;
  arguments?: unknown[];
  data?: unknown;
};

type Pos = { line: number; character: number };

export function groupOf(kind: string | undefined): FixItem["group"] {
  if (kind?.startsWith("refactor")) return "Refactor";
  if (kind?.startsWith("source")) return "Whole file";
  return "Fix";
}

const cmp = (a: Pos, b: Pos) => a.line - b.line || a.character - b.character;

/** The messages an action could be about: those touching the range. */
export function touching(all: readonly LspRawDiagnostic[], range: { start: Pos; end: Pos }): LspRawDiagnostic[] {
  return all.filter((d) => cmp(d.range.start, range.end) <= 0 && cmp(d.range.end, range.start) >= 0);
}

async function runAction(client: GearLspClient, action: LspCodeAction): Promise<void> {
  try {
    let a = action;
    // A bare command (the older form) carries its name as text.
    if (typeof a.command === "string") return void (await client.executeCommand({ title: a.title, command: a.command, arguments: a.arguments }));
    const provider = client.capabilities?.codeActionProvider as { resolveProvider?: boolean } | boolean | undefined;
    if (!a.edit && typeof provider === "object" && provider.resolveProvider) a = (await client.codeActionResolve(a)) ?? a;
    if (a.edit) await applyWorkspaceEdit(a.edit, a.title);
    if (a.command && typeof a.command === "object") await client.executeCommand({ ...a.command, title: a.title });
    if (!a.edit && !a.command) toast.info("The language server had nothing to change");
  } catch (e) {
    toast.error(`Couldn't do “${action.title}”`, { description: String((e as { message?: unknown } | null)?.message ?? e) });
  }
}

export function lspCodeActions(client: GearLspClient, uri: string): Extension {
  return fixSource.of(async (view: EditorView, from: number, to: number) => {
    if (!client.ready || !client.capabilities?.codeActionProvider) return [];
    const at = (pos: number): Pos => {
      const line = view.state.doc.lineAt(pos);
      return { line: line.number - 1, character: pos - line.from };
    };
    const known = client.diagnosticsOf(uri);
    let range = { start: at(from), end: at(to) };
    // Just a cursor: the whole message it is on, or else the ones on its line.
    if (from === to) {
      const line = view.state.doc.lineAt(from);
      const near = touching(known, range).length ? touching(known, range) : touching(known, { start: at(line.from), end: at(line.to) });
      if (near.length) range = { start: near.reduce((m, d) => (cmp(d.range.start, m) < 0 ? d.range.start : m), near[0].range.start), end: near.reduce((m, d) => (cmp(d.range.end, m) > 0 ? d.range.end : m), near[0].range.end) };
    }
    const actions = await client.codeActions({ textDocument: { uri }, range, context: { diagnostics: touching(known, range), triggerKind: 1 } });
    // Servers also list what can't be done here, with the reason.
    return actions.filter((a) => !a.disabled).map((a): FixItem => ({ title: a.title, group: groupOf(a.kind), preferred: a.isPreferred, run: () => runAction(client, a) }));
  });
}
