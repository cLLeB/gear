import { AiMagicIcon, ArrowUp02Icon, Cancel01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IS_MAC } from "@/lib/platform";
import { useAcpStore } from "@/modules/ai/acp/store";
import { engineLabel } from "@/modules/ai/acp/EngineSwitcher";
import { WorkingDots } from "@/modules/ai/components/panelParts";
import { acceptInlineEdit, cancelInlineEdit, rejectInlineEdit, submitInlineEdit, useInlineEdit } from "./inlineEdit";

const MOD = IS_MAC ? "⌘" : "Ctrl";
const WIDTH = 440;

/** Where to float: just above the region, or below it when there's no room. */
function usePosition() {
  const view = useInlineEdit((s) => s.view);
  const target = useInlineEdit((s) => s.target);
  const reviewEnd = useInlineEdit((s) => s.reviewEnd);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!view || !target) return setPos(null);
    let frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const len = view.state.doc.length;
        const box = view.dom.getBoundingClientRect();
        // Reviewing: under the new code, so the diff stays visible. Prompting: above the region when there is room.
        const startC = view.coordsAtPos(Math.min(target.from, len));
        const endC = view.coordsAtPos(Math.min(reviewEnd ?? target.to, len));
        const c = startC ?? endC;
        if (!c) return setPos(null);
        const below = (endC ?? c).bottom + 6;
        const above = c.top - 48;
        // Reviewing: docked at the bottom of the editor, clear of the code under review.
        if (reviewEnd !== null) {
          setPos({ top: Math.min(box.bottom, window.innerHeight) - 56, left: Math.max(box.left + 8, box.left + (box.width - WIDTH) / 2) });
          return;
        }
        const top = above > box.top + 4 ? above : below;
        const left = Math.max(box.left + 8, Math.min(c.left, box.right - WIDTH - 8));
        setPos({ top, left });
      });
    };
    place();
    view.scrollDOM.addEventListener("scroll", place);
    window.addEventListener("resize", place);
    const ro = new ResizeObserver(place);
    ro.observe(view.contentDOM);
    return () => {
      cancelAnimationFrame(frame);
      view.scrollDOM.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      ro.disconnect();
    };
  }, [view, target, reviewEnd]);
  return pos;
}

export function InlineEditOverlay() {
  const view = useInlineEdit((s) => s.view);
  const phase = useInlineEdit((s) => s.phase);
  const target = useInlineEdit((s) => s.target);
  const error = useInlineEdit((s) => s.error);
  const instruction = useInlineEdit((s) => s.instruction);
  const engine = useAcpStore((s) => s.engine);
  const pos = usePosition();
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (phase === "prompt" && view) {
      setText(instruction);
      requestAnimationFrame(() => inputRef.current?.select());
    }
  }, [phase, view, instruction]);

  // While reviewing, the editor keeps focus: Mod+Enter keeps, Escape reverts.
  useEffect(() => {
    if (phase !== "review") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        acceptInlineEdit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        rejectInlineEdit();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [phase]);

  if (!view || !target || !pos) return null;
  const who = engine === "gear" ? "Gear" : engineLabel(engine);
  return createPortal(
    <div
      data-inline-edit={phase}
      style={{ top: pos.top, left: pos.left, width: WIDTH }}
      className="fixed z-50 flex items-center gap-1.5 rounded-xl border border-primary/30 bg-card/95 p-1.5 shadow-xl backdrop-blur-md"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
        <HugeiconsIcon icon={AiMagicIcon} size={12} />
      </span>
      {phase === "prompt" && (
        <>
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitInlineEdit(text);
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancelInlineEdit();
              }
            }}
            placeholder={target.insert ? "Write code that… (Enter)" : "Change this code to… (Enter)"}
            className="min-w-0 flex-1 bg-transparent px-1 text-[12.5px] outline-none placeholder:text-muted-foreground/70"
            data-inline-edit-input
          />
          {error && (
            <span className="max-w-40 truncate text-[11px] text-destructive" title={error}>
              {error}
            </span>
          )}
          <button type="button" disabled={!text.trim()} onClick={() => void submitInlineEdit(text)} title="Send (Enter)" className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground disabled:opacity-40">
            <HugeiconsIcon icon={ArrowUp02Icon} size={12} />
          </button>
        </>
      )}
      {phase === "working" && (
        <>
          <div className="min-w-0 flex-1 px-1">
            <WorkingDots label={`${who} is editing…`} />
          </div>
          <button type="button" onClick={cancelInlineEdit} className="shrink-0 rounded-lg px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground">
            Cancel
          </button>
        </>
      )}
      {phase === "review" && (
        <>
          <span className="min-w-0 flex-1 truncate px-1 text-[11.5px] text-muted-foreground" title={instruction}>
            {instruction}
          </span>
          <button type="button" onClick={rejectInlineEdit} title="Revert (Esc)" className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground" data-inline-reject>
            <HugeiconsIcon icon={Cancel01Icon} size={11} />
            Reject <kbd className="text-[9.5px] opacity-60">Esc</kbd>
          </button>
          <button type="button" onClick={acceptInlineEdit} title={`Keep (${MOD}+Enter)`} className="flex shrink-0 items-center gap-1 rounded-lg bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground" data-inline-accept>
            <HugeiconsIcon icon={Tick02Icon} size={11} />
            Accept <kbd className="text-[9.5px] opacity-70">{MOD}⏎</kbd>
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}
