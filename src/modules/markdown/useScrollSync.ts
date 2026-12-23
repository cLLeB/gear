import { type RefObject, useCallback, useEffect, useRef } from "react";
import type { EditorView } from "@codemirror/view";
import { type Anchor, lineForTop, topForLine } from "./model";

/** Blocks of the page with the source line and position of each. */
function anchorsOf(page: HTMLElement): { anchors: Anchor[]; scale: number } {
  const box = page.getBoundingClientRect();
  // App zoom: rectangles are in screen pixels, scroll positions are not.
  const scale = page.offsetHeight ? box.height / page.offsetHeight : 1;
  const anchors: Anchor[] = [];
  for (const el of page.querySelectorAll<HTMLElement>("[data-line]")) {
    anchors.push({ line: Number(el.dataset.line), top: (el.getBoundingClientRect().top - box.top) / scale + page.scrollTop });
  }
  return { anchors, scale };
}

/** Where line `lines + 1` would be: the end of the page. */
const endOf = (page: HTMLElement, lines: number): Anchor => ({ line: lines + 1, top: page.scrollHeight });

function editorLine(view: EditorView): number {
  const top = view.scrollDOM.scrollTop - view.documentPadding.top;
  const block = view.lineBlockAtHeight(Math.max(0, top));
  const into = block.height ? Math.min(1, Math.max(0, (top - block.top) / block.height)) : 0;
  return view.state.doc.lineAt(block.from).number + into;
}

/**
 * Keeps the editor and the page at the same place. Whichever the user last
 * scrolled, pressed or typed in leads; the other only follows.
 */
export function useScrollSync(page: RefObject<HTMLElement | null>, view: EditorView | null, enabled: boolean): { goToLine: (line: number) => void } {
  const leader = useRef<"editor" | "page">("editor");

  const followEditor = useCallback(() => {
    const el = page.current;
    if (!el || !view) return;
    const s = view.scrollDOM;
    // The ends always meet, however different the two heights are.
    if (s.scrollTop + s.clientHeight >= s.scrollHeight - 2 && s.scrollTop > 0) el.scrollTop = el.scrollHeight;
    else el.scrollTop = s.scrollTop <= 0 ? 0 : topForLine(anchorsOf(el).anchors, editorLine(view), endOf(el, view.state.doc.lines));
  }, [page, view]);

  const followPage = useCallback(() => {
    const el = page.current;
    if (!el || !view) return;
    const line = lineForTop(anchorsOf(el).anchors, el.scrollTop, endOf(el, view.state.doc.lines));
    const n = Math.min(view.state.doc.lines, Math.max(1, Math.floor(line)));
    const block = view.lineBlockAt(view.state.doc.line(n).from);
    view.scrollDOM.scrollTop = el.scrollTop <= 0 ? 0 : view.documentPadding.top + block.top + (line - n) * block.height;
  }, [page, view]);

  useEffect(() => {
    const el = page.current;
    if (!el || !view || !enabled) return;
    let frame = 0;
    const once = (run: () => void) => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          run();
        });
    };
    const lead = (who: "editor" | "page") => () => {
      leader.current = who;
    };
    const ofEditor = lead("editor");
    const ofPage = lead("page");
    const onEditor = () => leader.current === "editor" && once(followEditor);
    const onPage = () => leader.current === "page" && once(followPage);
    const signs = ["wheel", "pointerdown", "keydown", "touchstart"] as const;
    for (const s of signs) {
      view.dom.addEventListener(s, ofEditor, { passive: true, capture: true });
      el.addEventListener(s, ofPage, { passive: true, capture: true });
    }
    view.scrollDOM.addEventListener("scroll", onEditor, { passive: true });
    el.addEventListener("scroll", onPage, { passive: true });
    once(followEditor);
    // Text drawn, images loaded or the window resized: the page moved under us.
    const ro = new ResizeObserver(() => onEditor());
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      for (const s of signs) {
        view.dom.removeEventListener(s, ofEditor, { capture: true });
        el.removeEventListener(s, ofPage, { capture: true });
      }
      view.scrollDOM.removeEventListener("scroll", onEditor);
      el.removeEventListener("scroll", onPage);
    };
  }, [page, view, enabled, followEditor, followPage]);

  const goToLine = useCallback(
    (line: number) => {
      if (!view) return;
      const at = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, line))).from;
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
      view.focus();
    },
    [view],
  );
  return { goToLine };
}
