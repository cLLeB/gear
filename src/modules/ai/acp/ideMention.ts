// "Mention in Claude Code": puts @file#L3-7 for the editor's file and selection
// into the prompt of every Claude Code linked to Gear (IdeLinkBridge), as
// VS Code's Ctrl+Alt+K does, and brings the terminal running it forward.

import { invoke } from "@tauri-apps/api/core";
import { IS_WINDOWS } from "@/lib/platform";

type Editor = { path?: string; view: { state: { selection: { main: { from: number; to: number } }; doc: { lineAt: (p: number) => { number: number; from: number } } } } };

/** Claude Code connections that have spoken, by connection, with when they first did. */
const linked = new Map<number, number>();
const waiters = new Set<() => void>();

export function noteLinked(conn: number, at = Date.now()) {
  if (linked.has(conn)) return;
  linked.set(conn, at);
  for (const w of [...waiters]) w();
}

export function noteUnlinked(conn: number) {
  linked.delete(conn);
}

export const linkedCount = () => linked.size;

/** Resolves once a Claude Code links (and has had a moment to set up), or false after `ms`. */
export function whenLinked(ms: number): Promise<boolean> {
  if (linked.size) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      waiters.delete(onLink);
      clearTimeout(timer);
      // Its prompt listens a little after the connection opens.
      if (ok) setTimeout(() => resolve(true), 1500);
      else resolve(false);
    };
    const onLink = () => done(true);
    const timer = setTimeout(() => done(false), ms);
    waiters.add(onLink);
  });
}

/** The at_mentioned notification for an editor: its file, and the selected lines (from 0) when there is a selection. */
export function mentionNotice(ed: Editor | null): string | null {
  if (!ed?.path) return null;
  const { state } = ed.view;
  const { from, to } = state.selection.main;
  const params: { filePath: string; lineStart?: number; lineEnd?: number } = { filePath: ed.path.replace(/\//g, IS_WINDOWS ? "\\" : "/") };
  if (from !== to) {
    const start = state.doc.lineAt(from);
    const end = state.doc.lineAt(to);
    params.lineStart = start.number - 1;
    // A selection that ends at the start of a line doesn't take that line.
    params.lineEnd = (end.from === to && end.number > start.number ? end.number - 1 : end.number) - 1;
  }
  return JSON.stringify({ jsonrpc: "2.0", method: "at_mentioned", params });
}

/** The terminal leaf running Claude Code, if Gear can tell. */
async function claudeLeaf(): Promise<number | null> {
  const [{ useAgentActivityStore }, { leafIdForPty, runningCommand }, { leafIds }, { app }] = await Promise.all([
    import("@/modules/terminal/lib/agentActivity"),
    import("@/modules/terminal/lib/useTerminalSession"),
    import("@/modules/terminal"),
    import("@/app/appBridge"),
  ]);
  for (const [pty, agent] of Object.entries(useAgentActivityStore.getState().agents)) {
    if (/claude/i.test(agent)) {
      const leaf = leafIdForPty(Number(pty));
      if (leaf !== null) return leaf;
    }
  }
  const leaves = app()
    .tabs()
    .flatMap((t) => (t.kind === "terminal" ? leafIds(t.paneTree) : []));
  return leaves.find((l) => /^\s*claude(\.exe)?(\s|$)/i.test(runningCommand(l) ?? "")) ?? null;
}

async function showClaudeTerminal() {
  const leaf = await claudeLeaf();
  if (leaf === null) return;
  const [{ leafIds }, { app }, { focusSlot }] = await Promise.all([import("@/modules/terminal"), import("@/app/appBridge"), import("@/modules/terminal/lib/rendererPool")]);
  const tab = app()
    .tabs()
    .find((t) => t.kind === "terminal" && leafIds(t.paneTree).includes(leaf));
  if (!tab) return;
  app().activateTab(tab.id);
  setTimeout(() => focusSlot(leaf), 50);
}

/**
 * Mentions the editor's file and selection in Claude Code. Without a linked
 * Claude Code, offers to start one in a terminal and mentions it there.
 */
export async function mentionInClaudeCode(ed: Editor | null): Promise<void> {
  const { toast } = await import("sonner");
  const notice = mentionNotice(ed);
  if (!notice) {
    toast("Open a file to mention it in Claude Code.");
    return;
  }
  const send = () => invoke<number>("ide_link_broadcast", { text: notice }).catch(() => 0);
  if ((await send()) > 0) {
    await showClaudeTerminal();
    return;
  }
  const { app } = await import("@/app/appBridge");
  toast("Claude Code isn't running in Gear", {
    description: "Start it in a terminal and the mention goes into its prompt.",
    duration: 10_000,
    action: {
      label: "Start Claude Code",
      onClick: () => {
        app().openTerminal({ cwd: app().workspaceRoot(), command: "claude" });
        // It may first ask to trust the folder, or to log in.
        void whenLinked(180_000).then(async (ok) => {
          if (ok && (await send()) > 0) await showClaudeTerminal();
        });
      },
    },
  });
}
