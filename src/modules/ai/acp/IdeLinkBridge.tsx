// Claude Code's IDE link: `claude` in Gear's terminal (or any terminal in this
// folder, through /ide) connects to Gear and gets the same IDE tools as the
// AI panel's Claude Code. The backend listens and passes messages here
// (src-tauri/src/modules/ide_link.rs); the tools answer them.

import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { IS_WINDOWS } from "@/lib/platform";
import { getActiveEditor } from "@/modules/editor/lib/activeEditor";
import { noteLinked, noteUnlinked } from "./ideMention";
import { answerMcp } from "./ideServer";

type IdeEvent = { kind: "message"; conn: number; text: string } | { kind: "closed"; conn: number };

const SEVERITY = { error: "Error", warning: "Warning", info: "Information", hint: "Hint" } as const;
const fileUri = (path: string) => `file:///${path.replace(/\\/g, "/").replace(/^\/+/, "")}`;
const pathOfUri = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\/\/?/, "")).replace(/\\/g, "/").toLowerCase();

/**
 * Claude Code's own `getDiagnostics` call (it compares them before and after
 * its edits): every known problem, or one file's, in VS Code's shape.
 */
export function diagnosticsFor(files: readonly { path: string; problems: readonly { line: number; column: number; severity: string; message: string; source: string }[] }[], uri?: string) {
  const want = uri ? pathOfUri(uri).replace(/^\/(?=[a-z]:)/, "") : null;
  return files
    .filter((f) => !want || f.path.replace(/\\/g, "/").toLowerCase() === want)
    .map((f) => ({
      uri: fileUri(f.path),
      diagnostics: f.problems.map((p) => ({
        message: p.message,
        severity: SEVERITY[p.severity as keyof typeof SEVERITY] ?? "Information",
        source: p.source,
        range: { start: { line: Math.max(0, p.line - 1), character: Math.max(0, p.column - 1) }, end: { line: Math.max(0, p.line - 1), character: Math.max(0, p.column - 1) } },
      })),
    }));
}

/** One JSON-RPC message from Claude Code, answered (requests) or let go (notifications, replies). */
export async function answerIdeMessage(text: string, root: string | null): Promise<string | null> {
  let msg: { id?: number | string; method?: string; params?: Record<string, unknown> };
  try {
    msg = JSON.parse(text);
  } catch {
    return null;
  }
  if (msg.id === undefined || typeof msg.method !== "string") return null;
  const reply = (content: { type: "text"; text: string }[]) => JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content } });
  const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
  if (msg.method === "tools/call" && msg.params?.name === "getDiagnostics") {
    const { byFile, useProblems } = await import("@/modules/problems/store");
    return reply([{ type: "text", text: JSON.stringify(diagnosticsFor(byFile(useProblems.getState()), args.uri as string | undefined)) }]);
  }
  if (msg.method === "tools/call" && msg.params?.name === "openDiff") return reply(await openDiff(args));
  if (msg.method === "tools/call" && (msg.params?.name === "close_tab" || msg.params?.name === "closeAllDiffTabs")) {
    closeDiffs(msg.params.name === "close_tab" ? String(args.tab_name ?? "") : null);
    return reply([{ type: "text", text: "TAB_CLOSED" }]);
  }
  const out = await answerMcp({ method: msg.method, params: msg.params ?? {} }, root);
  if ("result" in out && msg.method === "tools/list") (out.result as { tools: unknown[] }).tools.push(...DIFF_TOOLS);
  return JSON.stringify("result" in out ? { jsonrpc: "2.0", id: msg.id, result: out.result } : { jsonrpc: "2.0", id: msg.id, error: out.error });
}

// Claude Code shows an edit it proposes in the IDE's diff view, and waits for
// Accept (TAB_CLOSED: it writes the file itself) or Reject (DIFF_REJECTED);
// answered in the terminal instead, it closes the view with close_tab.
const DIFF_TOOLS = [
  { name: "openDiff", description: "Show a proposed edit to the user in Gear's diff view and wait for Accept or Reject.", inputSchema: { type: "object", properties: { old_file_path: { type: "string" }, new_file_path: { type: "string" }, new_file_contents: { type: "string" }, tab_name: { type: "string" } }, required: ["old_file_path", "new_file_contents"] } },
  { name: "close_tab", description: "Close a diff view opened by openDiff.", inputSchema: { type: "object", properties: { tab_name: { type: "string" } } } },
  { name: "closeAllDiffTabs", description: "Close every diff view opened by openDiff.", inputSchema: { type: "object", properties: {} } },
];

type Decision = { type: "text"; text: string }[];
const openDiffs = new Map<string, (d: Decision) => void>();

function closeDiffs(tab: string | null) {
  for (const [name, settle] of [...openDiffs]) if (tab === null || name === tab) settle([{ type: "text", text: "TAB_CLOSED" }]);
}

async function openDiff(args: Record<string, unknown>): Promise<Decision> {
  const path = String(args.new_file_path ?? args.old_file_path ?? "");
  const proposed = String(args.new_file_contents ?? "");
  const tab = String(args.tab_name ?? path);
  const [{ native }, { openCompare, useCompareStore }] = await Promise.all([import("@/modules/ai/lib/native"), import("@/modules/compare/CompareDialog")]);
  let current = "";
  try {
    const r = await native.readFile(String(args.old_file_path ?? path));
    if (r.kind === "text") current = r.content;
  } catch {
    // A new file.
  }
  const name = path.replace(/\\/g, "/").split("/").pop() ?? path;
  return new Promise<Decision>((resolve) => {
    let done = false;
    const settle = (d: Decision) => {
      if (done) return;
      done = true;
      openDiffs.delete(tab);
      // Answered in the terminal: the view goes away.
      if (useCompareStore.getState().request?.title === title) useCompareStore.setState({ request: null });
      resolve(d);
    };
    const title = `Claude Code wants to change ${name}`;
    openDiffs.get(tab)?.([{ type: "text", text: "TAB_CLOSED" }]);
    openDiffs.set(tab, settle);
    openCompare({
      title,
      originalLabel: "Now",
      modifiedLabel: "Proposed",
      original: current,
      modified: proposed,
      languageHint: name,
      decide: {
        // Claude Code writes the file itself once accepted; Gear saving it first
        // would look like an outside change to the file it read.
        accept: () => settle([{ type: "text", text: "TAB_CLOSED" }]),
        reject: () => settle([{ type: "text", text: "DIFF_REJECTED" }, { type: "text", text: tab }]),
      },
      // Closed without a choice: the question stays open in the terminal, which
      // closes this view (close_tab) once answered there.
      onClose: () => {},
    });
  });
}

/** What Claude Code shows as "In <file>" and sends with the prompt: the editor's file and selection. */
export function selectionNotice(ed: { path?: string; view: { state: { selection: { main: { from: number; to: number } }; doc: { lineAt: (p: number) => { number: number; from: number } }; sliceDoc: (a: number, b: number) => string } } } | null): string | null {
  if (!ed?.path) return null;
  const { state } = ed.view;
  const { from, to } = state.selection.main;
  const at = (pos: number) => {
    const line = state.doc.lineAt(pos);
    return { line: line.number - 1, character: pos - line.from };
  };
  return JSON.stringify({
    jsonrpc: "2.0",
    method: "selection_changed",
    params: { filePath: ed.path.replace(/\//g, IS_WINDOWS ? "\\" : "/"), text: state.sliceDoc(from, to).slice(0, 50_000), selection: { start: at(from), end: at(to), isEmpty: from === to } },
  });
}

export function IdeLinkBridge({ root }: { root: string | null }) {
  // The selection, whenever it changes, for every Claude Code linked to Gear.
  useEffect(() => {
    let last: string | null = null;
    const id = setInterval(() => {
      const now = selectionNotice(getActiveEditor());
      if (!now || now === last) return;
      last = now;
      void invoke("ide_link_broadcast", { text: now }).catch(() => {});
    }, 500);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const ch = new Channel<IdeEvent>();
    ch.onmessage = (e) => {
      if (e.kind === "closed") {
        noteUnlinked(e.conn);
        return;
      }
      noteLinked(e.conn);
      void answerIdeMessage(e.text, root).then((reply) => {
        if (reply) void invoke("ide_link_send", { conn: e.conn, text: reply }).catch(() => {});
      });
    };
    // Without Claude Code installed this refuses; nothing to do then.
    void invoke<number>("ide_link_start", { folders: root ? [root] : [], onEvent: ch }).catch(() => {});
  }, [root]);
  return null;
}
