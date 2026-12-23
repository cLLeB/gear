import { ArrowDown01Icon, ArrowUp01Icon, GitCompareIcon, Undo02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { toast } from "sonner";
import { invoke } from "@tauri-apps/api/core";
import { app } from "@/app/appBridge";
import { firstAiEdit } from "@/modules/ai/inline/aiEditsView";
import { aiEditOf, aiWrote, forgetAiEdit, onAiEditSettled, settleAiEdit, useAiEdits } from "@/modules/ai/lib/aiEdits";
import { pathKey } from "@/modules/ai/lib/checkpoints";
import { native } from "@/modules/ai/lib/native";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { openCompare } from "@/modules/compare/CompareDialog";
import { editorViewForPath } from "@/modules/editor/lib/activeEditor";
import { confirmPick } from "@/modules/quick-pick/store";
import { commitAgentChanges } from "./commitChanges";
import { changeStats, effective, type FileChange, totals } from "./changes";
import { useAcpStore } from "./store";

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
    title: `${base(c.path)} — changes by the AI`,
    originalLabel: c.original === null ? "(new file)" : "before",
    modifiedLabel: "now",
    original: c.original ?? "",
    modified: c.current,
    languageHint: c.path,
  });
}

/**
 * Open the file where its changes can be kept or undone one by one. Falls
 * back to the side-by-side diff when there is nothing to show in it.
 */
async function reviewInEditor(c: FileChange, by: "gear" | "agent"): Promise<boolean> {
  if (c.original !== null) {
    // From a chat of an earlier day, or kept already: show them again.
    if (!aiEditOf(c.path)) aiWrote(c.path, c.original, c.current, by);
    app().openFile(c.path);
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const v = editorViewForPath(c.path);
      if (v && firstAiEdit(v)) return true;
    }
  }
  showDiff(c);
  return false;
}

/** Step through every edited file in the editor, one after another. */
let stopReview: (() => void) | undefined;
function reviewAll(changes: FileChange[], by: "gear" | "agent") {
  stopReview?.();
  const queue = changes.filter((c) => c.original !== null);
  const created = changes.length - queue.length;
  if (!queue.length) return void toast.info("Only new files: open them from the list");
  let at = 0;
  const step = async () => {
    // A file that can't show its changes doesn't hold up the others.
    while (at < queue.length && !(await reviewInEditor(queue[at], by))) at++;
    if (at < queue.length) return;
    stopReview?.();
    toast.success(`Reviewed ${queue.length} ${queue.length === 1 ? "file" : "files"}`, created ? { description: `${created} new ${created === 1 ? "file is" : "files are"} in the list` } : undefined);
  };
  const off = onAiEditSettled((path) => {
    if (at >= queue.length || pathKey(path) !== pathKey(queue[at].path)) return;
    at++;
    // The next file opens once this one is settled.
    setTimeout(() => void step(), 0);
  });
  stopReview = () => {
    off();
    at = queue.length;
    stopReview = undefined;
  };
  void step();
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
    `${names} changed after the AI edited ${touched.length === 1 ? "it" : "them"}. Undo anyway?`,
    "Undo, and lose those later edits",
    "Undo puts back what was there before the AI",
  );
}

/** Above the composer: what a subscription agent changed in this chat, to review, undo or keep. */
export function ChangesBar() {
  const changes = effective(useAcpStore((s) => s.changes));
  const busy = useAcpStore((s) => s.status) === "working";
  const undo = useAcpStore((s) => s.undoChange);
  const undoAll = useAcpStore((s) => s.undoAllChanges);
  const keep = useAcpStore((s) => s.keepChanges);
  return <Changes changes={changes} busy={busy} by="agent" undoChange={undo} undoAll={undoAll} keep={keep} />;
}

async function undoGearEdit(path: string): Promise<void> {
  const edit = aiEditOf(path);
  if (!edit) return;
  if (edit.original === null) await invoke("fs_delete", { path, workspace: currentWorkspaceEnv() });
  else await native.writeFile(path, edit.original, "user");
  forgetAiEdit(path);
}

/** The same for Gear's own agent: whatever it wrote that hasn't been looked at. */
export function GearChangesBar({ busy }: { busy: boolean }) {
  const files = useAiEdits((s) => s.files);
  const mine = files.filter((f) => f.by === "gear");
  const undoAll = async () => {
    for (const f of mine) await undoGearEdit(f.path);
  };
  return <Changes changes={mine} busy={busy} by="gear" undoChange={undoGearEdit} undoAll={undoAll} keep={() => mine.forEach((f) => settleAiEdit(f.path))} />;
}

function Changes({ changes, busy, by, undoChange, undoAll, keep }: { changes: FileChange[]; busy: boolean; by: "gear" | "agent"; undoChange: (path: string) => Promise<void>; undoAll: () => Promise<void>; keep: () => void }) {
  const [open, setOpen] = useState(false);
  if (changes.length === 0) return null;
  const t = totals(changes);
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
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5">
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex min-w-fit flex-1 items-center gap-1.5 text-left text-[11.5px]" aria-expanded={open}>
          <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowUp01Icon} size={12} className="shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-medium">
            {t.files} {t.files === 1 ? "file" : "files"}
          </span>
          <Stat added={t.added} removed={t.removed} />
        </button>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            disabled={busy}
            title={busy ? "Wait for the agent to finish" : "Put every file back as it was"}
            onClick={async () => {
              if (!(await confirmPick(`Undo the AI's changes to ${t.files} ${t.files === 1 ? "file" : "files"}?`, "Undo all changes", "Files it created are deleted"))) return;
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
            onClick={() => reviewAll(changes, by)}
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
      </div>
      {open && (
        <div className="max-h-48 overflow-y-auto border-t border-border/50 py-1">
          {changes.map((c) => {
            const s = changeStats(c);
            return (
              <div key={c.path} className="group flex items-center gap-2 px-2.5 py-1 text-[11.5px] hover:bg-muted/40" data-acp-change={c.path}>
                <button type="button" onClick={() => void reviewInEditor(c, by)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left" title={c.original === null ? c.path : `Review in the editor: ${c.path}`}>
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
