import { ArrowDown01Icon, ArrowUp01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { rangesOf } from "./find-text";

const ALL = "gear-chat-find";
const NOW = "gear-chat-find-now";
const highlights = () => (typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : null);

/** Whether a chat is being searched: what the chat folds away shows meanwhile, to be found. */
export const useChatFinding = create<{ on: boolean }>(() => ({ on: false }));

/** Ctrl+F in a conversation: marks every match and steps through them. */
export function FindInChat({ within }: { within: RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Range[]>([]);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const panel = () => within.current?.closest<HTMLElement>("[data-ai-panel],[data-ai-mini-window]") ?? within.current;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "f") return;
      if (!panel()?.contains(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(true);
      requestAnimationFrame(() => input.current?.select());
    };
    // Before the editor's and the terminal's own search.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [within]);

  const look = useCallback(() => {
    const next = open && query.trim() && within.current ? rangesOf(within.current, query) : [];
    setFound(next);
    return next;
  }, [open, query, within]);
  useEffect(() => {
    const on = open && !!query.trim();
    useChatFinding.setState({ on });
    if (on) return () => useChatFinding.setState({ on: false });
  }, [open, query]);
  useEffect(() => {
    look();
    setAt(0);
    if (!open || !within.current) return;
    // The reply being written grows; its text is searched as it comes.
    let timer = 0;
    const seen = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(look, 300);
    });
    seen.observe(within.current, { childList: true, subtree: true, characterData: true });
    return () => {
      seen.disconnect();
      window.clearTimeout(timer);
    };
  }, [look, open, within]);

  const now = found.length ? Math.min(at, found.length - 1) : -1;
  useEffect(() => {
    const h = highlights();
    if (!h) return;
    h.delete(ALL);
    h.delete(NOW);
    if (now < 0) return;
    h.set(ALL, new Highlight(...found));
    const one = new Highlight(found[now]);
    one.priority = 1;
    h.set(NOW, one);
    return () => {
      h.delete(ALL);
      h.delete(NOW);
    };
  }, [found, now]);
  const range = now < 0 ? null : found[now];
  useEffect(() => {
    range?.startContainer.parentElement?.scrollIntoView({ block: "center" });
    // Only when the user moves on, not whenever the text changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, query]);

  if (!open) return null;
  const step = (by: number) => found.length && setAt((now + by + found.length) % found.length);
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  return (
    <div className="absolute right-3 top-2 z-20 flex items-center gap-1 rounded-lg border border-border/60 bg-popover px-2 py-1 shadow-md" data-chat-find data-no-find>
      <input
        ref={input}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
          } else if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          }
        }}
        autoFocus
        placeholder="Find in this chat"
        aria-label="Find in this chat"
        className="w-40 bg-transparent text-[12px] outline-none placeholder:text-muted-foreground"
      />
      <span className="min-w-10 text-right text-[10.5px] tabular-nums text-muted-foreground">{query.trim() ? (found.length ? `${now + 1}/${found.length}` : "none") : ""}</span>
      {(
        [
          [ArrowUp01Icon, "Previous (Shift+Enter)", () => step(-1)],
          [ArrowDown01Icon, "Next (Enter)", () => step(1)],
          [Cancel01Icon, "Close (Esc)", close],
        ] as const
      ).map(([icon, label, run]) => (
        <button key={label} type="button" title={label} aria-label={label} onClick={run} className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
          <HugeiconsIcon icon={icon} size={12} strokeWidth={2} />
        </button>
      ))}
    </div>
  );
}
