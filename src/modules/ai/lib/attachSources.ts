// One-click context for the AI composer: things worth showing the agent that
// would otherwise need copying — the last terminal command's output, the Run
// panel's output, the problems in the open file, the uncommitted diff.

import { forEachDiagnostic } from "@codemirror/lint";
import { app } from "@/app/appBridge";
import { redactSensitive } from "@/modules/ai/lib/redact";
import { getActiveEditor } from "@/modules/editor/lib/activeEditor";
import { git, currentRepoRoot } from "@/modules/git-actions/gitCli";
import { runOutputText, useRunDock } from "@/modules/run/lib/runDock";
import { leafIds, lastFinishedCommand } from "@/modules/terminal";
import { serializeLeaf } from "@/modules/terminal/lib/useTerminalSession";

export type Attachment = { name: string; text: string };

/** Long output keeps its end, where errors usually are; tokens and keys are masked before it goes to a model. */
export function tail(text: string, maxChars = 20000): string {
  if (text.length <= maxChars) return redactSensitive(text);
  return redactSensitive(`… (${text.length - maxChars} earlier characters left out)\n${text.slice(-maxChars)}`);
}

/** The most recent command that finished in any (non-private) terminal, with its output. */
export function lastTerminalOutput(): Attachment | null {
  let best: ReturnType<typeof lastFinishedCommand> = null;
  for (const t of app().tabs()) {
    // Private terminals are never shared with AI.
    if (t.kind !== "terminal" || t.run || t.private) continue;
    for (const leaf of leafIds(t.paneTree)) {
      const c = lastFinishedCommand(leaf);
      if (c && !c.isPrivate && (!best || c.finishedAt > best.finishedAt)) best = c;
    }
  }
  if (!best) return null;
  const head = `$ ${best.command}${best.exitCode !== null && best.exitCode !== 0 ? `   (exit ${best.exitCode})` : ""}`;
  return { name: "terminal output", text: `${head}\n${tail(best.output ?? "(no output captured)")}` };
}

/** What the latest run in the Run panel printed. */
export function runPanelOutput(): Attachment | null {
  const runs = Object.values(useRunDock.getState().runs).sort((a, b) => b.startedAt - a.startedAt);
  const run = runs[0];
  if (!run) return null;
  const out = runOutputText(serializeLeaf(run.leafId, "text") ?? "", run.command);
  const status = run.status === "running" ? "still running" : run.status === "stopped" ? "stopped" : `exit ${run.exitCode ?? "?"}`;
  return { name: "run output", text: `$ ${run.command}   (${status})\n${tail(out || "(no output)")}` };
}

/** The diagnostics shown in the open file, one per line. */
export function editorProblems(): Attachment | null {
  const ed = getActiveEditor();
  if (!ed?.path) return null;
  const lines: string[] = [];
  forEachDiagnostic(ed.view.state, (d, from) => {
    const line = ed.view.state.doc.lineAt(from).number;
    lines.push(`${line}: ${d.severity}: ${d.message}${d.source ? ` (${d.source})` : ""}`);
  });
  if (lines.length === 0) return null;
  const name = ed.path.replace(/\\/g, "/").split("/").pop() ?? ed.path;
  return { name: `problems in ${name}`, text: `${ed.path}\n${lines.join("\n")}` };
}

/** Uncommitted changes (staged and unstaged) as a diff. */
export async function uncommittedDiff(): Promise<Attachment | null> {
  const root = await currentRepoRoot();
  if (!root) return null;
  const r = await git(root, ["diff", "HEAD", "--no-color"], 30);
  const text = r.stdout.trim();
  if (!r.ok || !text) return null;
  return { name: "uncommitted diff", text: tail(text, 60000) };
}
