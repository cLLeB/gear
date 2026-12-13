import { ArrowDown01Icon, ArrowUp01Icon, GitCompareIcon, Undo02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { toast } from "sonner";
import type { EditorView } from "@codemirror/view";
import { app } from "@/app/appBridge";
import { reviewChangesInEditor } from "@/modules/ai/inline/inlineEdit";
import { native } from "@/modules/ai/lib/native";
import { openCompare } from "@/modules/compare/CompareDialog";
import { editorViewForPath } from "@/modules/editor/lib/activeEditor";
import { confirmPick } from "@/modules/quick-pick/store";
import { commitAgentChanges } from "./commitChanges";
import { changeStats, effective, type FileChange, totals } from "./changes";
import { engineLabel } from "./EngineSwitcher";
import { useAcpStore } from "./store";

const toLf = (s: string) => s.replace(/\r\n/g, "\n");
const base = (p: string) => p.replace(/\\/g, "/").split("/").pop() ?? p;
const dir = (p: string) => p.replace(/\\/g, "/").split("/").slice(-3, -1).join("/");

function Stat({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="shrink-0 font-mono text-[10.5px] tabular-nums">
      <span className="text-emerald-600 dark:text-emerald-400">+{added}</span> <span className="text-rose-600 dark:text-rose-400">−{removed}</span>
    </span>
  );
}

function showDiff(c: FileChange) {
  openCompare({
    title: `${base(c.path)} — changes by the agent`,
    originalLabel: c.original === null ? "(new file)" : "before",
    modifiedLabel: "now",
    original: c.original ?? "",
    modified: c.current,
    languageHint: c.path,
  });
}

/**
 * Open the file with the agent's changes shown inline against how it was,
 * to keep or undo them chunk by chunk. Falls back to the side-by-side diff
 * when the editor holds something else (unsaved edits).
 */
async function reviewInEditor(c: FileChange, agent: string, label = `Changes by ${agent}`, then?: () => void): Promise<boolean> {
  if (c.original === null) {
    showDiff(c);
    return false;
  }
  // The editor holds text with \n line endings whatever the file uses on
  // disk, so compare and diff in that form, and write back in the file's own.
  const original = toLf(c.original);
  const current = toLf(c.current);
  const crlf = c.current.includes("\r\n");
  app().openFile(c.path);
  let view: EditorView | null = null;
  for (let i = 0; i < 40 && !view; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const v = editorViewForPath(c.path);
    if (v && v.state.doc.toString() === current) view = v;
  }
  if (!view) {
    toast.info("The editor has other changes to this file: showing a side-by-side diff");
    showDiff(c);
    return false;
  }
  const shown = reviewChangesInEditor(view, original, label, (v) => {
    const kept = v.state.doc.toString();
    const now = crlf ? kept.replace(/\n/g, "\r\n") : kept;
    useAcpStore.getState().settleChange(c.path, now);
    // The next file opens once this one is settled.
    if (then) setTimeout(then, 0);
    if (kept === current) return;
    // Undone chunks changed the buffer. Saving it would trip the editor's
    // "changed on disk" check (the agent wrote the file), so put the buffer
    // back to what's on disk and write the result like an undo does; the
    // editor then reloads the clean buffer.
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: current } });
    void native.writeFile(c.path, now, "user").catch((e) => toast.error(`Couldn't save ${base(c.path)}: ${e instanceof Error ? e.message : String(e)}`));
  });
  if (!shown) showDiff(c);
  return shown;
}

/** Step through every edited file in the editor, one after another. */
function reviewAll(changes: FileChange[], agent: string) {
  const queue = changes.filter((c) => c.original !== null);
  const created = changes.length - queue.length;
  if (!queue.length) return void toast.info("Only new files: open them from the list");
  const step = async (i: number) => {
    if (i >= queue.length) {
      toast.success(`Reviewed ${queue.length} ${queue.length === 1 ? "file" : "files"}`, created ? { description: `${created} new ${created === 1 ? "file is" : "files are"} in the list` } : undefined);
      return;
    }
    const started = await reviewInEditor(queue[i], agent, `${base(queue[i].path)} · ${i + 1} of ${queue.length} · changes by ${agent}`, () => void step(i + 1));
    if (!started) void step(i + 1);
  };
  void step(0);
}

/** Files whose content on disk is no longer what the agent left (edited since). */
async function editedSince(changes: FileChange[]): Promise<FileChange[]> {
  const out: FileChange[] = [];
  for (const c of changes) {
    try {
      const r = await native.readFile(c.path);
      if (r.kind !== "text" || r.content.replace(/\r\n/g, "\n") !== c.current.replace(/\r\n/g, "\n")) out.push(c);
    } catch {
      out.push(c); // gone: deleted or moved since
    }
  }
  return out;
}

/** Undo only after saying what else would be lost. */
async function confirmUndo(changes: FileChange[]): Promise<boolean> {
  const touched = await editedSince(changes);
  if (touched.length === 0) return true;
  const names = touched.map((c) => base(c.path)).join(", ");
  return confirmPick(
    `${names} changed after the agent edited ${touched.length === 1 ? "it" : "them"}. Undo anyway?`,
    "Undo, and lose those later edits",
    "Undo puts back the content from before this chat",
  );
}

/** Above the composer: what the agent changed in this chat, to review, undo or keep. */
export function ChangesBar() {
  const all = useAcpStore((s) => s.changes);
  const status = useAcpStore((s) => s.status);
  const undoChange = useAcpStore((s) => s.undoChange);
  const undoAll = useAcpStore((s) => s.undoAllChanges);
  const keep = useAcpStore((s) => s.keepChanges);
  const [open, setOpen] = useState(false);
  const agentName = engineLabel(useAcpStore((s) => s.engine));
  const changes = effective(all);
  if (changes.length === 0) return null;
  const t = totals(changes);
  const busy = status === "working";
  const run = async (what: () => Promise<void>, done: string) => {
    try {
      await what();
      toast.success(done);
    } catch (e) {
      toast.error(`Couldn't undo: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return (
    <div className="mx-2 mb-2 overflow-hidden rounded-xl border border-border/60 bg-card/70" data-acp-changes>
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11.5px]" aria-expanded={open}>
          <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowUp01Icon} size={12} className="shrink-0 text-muted-foreground" />
          <span className="truncate font-medium">
            {t.files} {t.files === 1 ? "file" : "files"} changed
          </span>
          <Stat added={t.added} removed={t.removed} />
        </button>
        <button
          type="button"
          disabled={busy}
          title={busy ? "Wait for the agent to finish" : "Put every file back as it was before this chat"}
          onClick={async () => {
            if (!(await confirmPick(`Undo the agent's changes to ${t.files} ${t.files === 1 ? "file" : "files"}?`, "Undo all changes", "Files it created are deleted"))) return;
            if (await confirmUndo(changes)) await run(undoAll, "Changes undone");
          }}
          className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
        >
          Undo all
        </button>
        <button
          type="button"
          disabled={busy}
          title={busy ? "Wait for the agent to finish" : "Go through each edited file in the editor, keeping or undoing its changes"}
          onClick={() => reviewAll(changes, agentName)}
          className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
          data-acp-review-all
        >
          Review
        </button>
        <button
          type="button"
          disabled={busy}
          title={busy ? "Wait for the agent to finish" : "Commit just these files, with a drafted message"}
          onClick={() => void commitAgentChanges(changes).then((done) => done && keep())}
          className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
          data-acp-commit
        >
          Commit…
        </button>
        <button type="button" onClick={keep} title="Keep the changes and stop tracking them" className="shrink-0 rounded-md bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/20">
          Keep
        </button>
      </div>
      {open && (
        <div className="max-h-48 overflow-y-auto border-t border-border/50 py-1">
          {changes.map((c) => {
            const s = changeStats(c);
            return (
              <div key={c.path} className="group flex items-center gap-2 px-2.5 py-1 text-[11.5px] hover:bg-muted/40" data-acp-change={c.path}>
                <button type="button" onClick={() => void reviewInEditor(c, agentName)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left" title={c.original === null ? c.path : `Review in the editor: ${c.path}`}>
                  <span className="truncate">{base(c.path)}</span>
                  {c.original === null && <span className="shrink-0 rounded bg-emerald-500/15 px-1 text-[9.5px] text-emerald-600 dark:text-emerald-400">new</span>}
                  <span className="truncate font-mono text-[10px] text-muted-foreground">{dir(c.path)}</span>
                </button>
                <Stat added={s.added} removed={s.removed} />
                <button type="button" title="Side-by-side diff" onClick={() => showDiff(c)} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground">
                  <HugeiconsIcon icon={GitCompareIcon} size={12} />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  title={c.original === null ? "Delete this new file" : "Undo the changes to this file"}
                  onClick={async () => {
                    if (await confirmUndo([c])) await run(() => undoChange(c.path), `${base(c.path)} restored`);
                  }}
                  className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-rose-500 disabled:opacity-50"
                >
                  <HugeiconsIcon icon={Undo02Icon} size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
