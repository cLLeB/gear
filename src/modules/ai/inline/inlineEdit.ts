// Edit with AI right in the editor: a prompt at the selection, the result
// applied as an inline diff (removed lines shown in place, each chunk can be
// kept or reverted), then accepted or rejected as a whole.

import { getChunks, rejectChunk, unifiedMergeView } from "@codemirror/merge";
import { EditorView } from "@codemirror/view";
import { create } from "zustand";
import { aiDiffCompartment } from "@/modules/editor/lib/extensions";
import { generateOneShot, oneShotUnavailableReason } from "@/modules/ai/lib/oneShot";
import { INLINE_SYSTEM, type InlineTarget, inlinePrompt, replacementFrom, targetFor } from "./prompt";

export type InlinePhase = "prompt" | "working" | "review";

interface InlineState {
  view: EditorView | null;
  target: InlineTarget | null;
  phase: InlinePhase;
  instruction: string;
  error: string | null;
  lang: string;
  path?: string;
  /** End of the new code while reviewing, to float the bar under it. */
  reviewEnd: number | null;
  /** Called once a review is kept or reverted (the agent-changes review saves the file). */
  onDone?: (view: EditorView) => void;
}

export const useInlineEdit = create<InlineState>(() => ({ view: null, target: null, phase: "prompt", instruction: "", error: null, lang: "", reviewEnd: null }));

/** Bumped to drop the reply of a request that was cancelled or replaced. */
let requestSeq = 0;

/** Small per-chunk Keep / Undo buttons, styled like the rest of the AI UI. */
function chunkControl(type: "accept" | "reject", action: (e: MouseEvent) => void): HTMLElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = type === "accept" ? "Keep" : "Undo";
  b.title = type === "accept" ? "Keep this change" : "Undo this change";
  b.className =
    type === "accept"
      ? "ml-1 rounded-md bg-primary/15 px-1.5 py-px font-sans text-[10.5px] font-medium text-primary hover:bg-primary/25"
      : "ml-1 rounded-md bg-muted px-1.5 py-px font-sans text-[10.5px] text-muted-foreground hover:text-foreground";
  b.onmousedown = action;
  return b;
}

function setMerge(view: EditorView, original: string | null) {
  const ext = original === null ? [] : unifiedMergeView({ original, mergeControls: chunkControl, highlightChanges: true, gutter: true, syntaxHighlightDeletions: true });
  view.dispatch({ effects: aiDiffCompartment.reconfigure(ext) });
}

/**
 * Show changes made outside the editor (by the agent) as an inline diff against
 * `original`, with the same keep/undo controls as an inline edit.
 */
export function reviewChangesInEditor(view: EditorView, original: string, label: string, onDone?: (view: EditorView) => void): boolean {
  const cur = useInlineEdit.getState();
  if (cur.phase === "review" && cur.view) acceptInlineEdit();
  setMerge(view, original);
  const chunks = getChunks(view.state)?.chunks ?? [];
  if (!chunks.length) {
    setMerge(view, null);
    return false;
  }
  const first = chunks[0];
  const last = chunks[chunks.length - 1];
  view.dispatch({ effects: EditorView.scrollIntoView(first.fromB, { y: "center" }) });
  useInlineEdit.setState({ view, target: { from: first.fromB, to: first.toB, insert: false }, phase: "review", instruction: label, error: null, lang: "", reviewEnd: last.toB, onDone });
  return true;
}

/** Replace [from, to) with `insert` and show it for review like an inline edit. */
export function applyAndReview(view: EditorView, from: number, to: number, insert: string, label: string): void {
  const cur = useInlineEdit.getState();
  if (cur.phase === "review" && cur.view) acceptInlineEdit();
  const original = view.state.doc.toString();
  view.dispatch({ changes: { from, to, insert }, userEvent: "input.ai" });
  if (!reviewChangesInEditor(view, original, label)) {
    // Nothing actually changed.
    close(view);
  }
}

export function openInlineEdit(view: EditorView, lang: string, path?: string): void {
  const cur = useInlineEdit.getState();
  if (cur.phase === "review" && cur.view) acceptInlineEdit();
  const sel = view.state.selection.main;
  const target = targetFor(view.state.doc.toString(), sel.from, sel.to);
  useInlineEdit.setState({ view, target, phase: "prompt", error: null, lang, path, instruction: cur.view === view ? cur.instruction : "", onDone: undefined });
}

export async function submitInlineEdit(instruction: string): Promise<void> {
  const { view, target, lang, path } = useInlineEdit.getState();
  if (!view || !target || !instruction.trim()) return;
  const why = oneShotUnavailableReason();
  if (why) return void useInlineEdit.setState({ error: why });
  const seq = ++requestSeq;
  useInlineEdit.setState({ phase: "working", instruction, error: null });
  const doc = view.state.doc.toString();
  const region = doc.slice(target.from, target.to);
  try {
    const reply = await generateOneShot({ system: INLINE_SYSTEM, prompt: inlinePrompt(doc, target, instruction, lang, path), maxOutputTokens: 4000, temperature: 0.2 });
    if (seq !== requestSeq) return;
    // The user may have typed meanwhile: only apply if the region is untouched.
    if (view.state.doc.sliceString(target.from, target.to) !== region) {
      useInlineEdit.setState({ phase: "prompt", error: "The code changed while waiting. Try again." });
      return;
    }
    const insert = replacementFrom(reply, target, region);
    const original = view.state.doc.toString();
    view.dispatch({ changes: { from: target.from, to: target.to, insert }, userEvent: "input.ai" });
    setMerge(view, original);
    useInlineEdit.setState({ phase: "review", reviewEnd: target.from + insert.length });
  } catch (e) {
    if (seq !== requestSeq) return;
    useInlineEdit.setState({ phase: "prompt", error: e instanceof Error ? e.message : String(e) });
  }
}

/** Keep the edit (whatever chunks weren't reverted). */
export function acceptInlineEdit(): void {
  const { view, onDone } = useInlineEdit.getState();
  if (view) setMerge(view, null);
  if (view) onDone?.(view);
  close(view);
}

/** Put every changed chunk back. */
export function rejectInlineEdit(): void {
  const { view, onDone } = useInlineEdit.getState();
  if (view) {
    for (let i = 0; i < 200; i++) {
      const chunks = getChunks(view.state)?.chunks;
      if (!chunks?.length || !rejectChunk(view, chunks[0].fromB)) break;
    }
    setMerge(view, null);
    onDone?.(view);
  }
  close(view);
}

/** Close the prompt; a request in flight is dropped. */
export function cancelInlineEdit(): void {
  requestSeq++;
  const { view, phase } = useInlineEdit.getState();
  if (phase === "review") return rejectInlineEdit();
  close(view);
}

function close(view: EditorView | null) {
  useInlineEdit.setState({ view: null, target: null, phase: "prompt", error: null, reviewEnd: null, onDone: undefined });
  view?.focus();
}
