import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { app } from "@/app/appBridge";
import { EditorPane, type EditorPaneHandle } from "@/modules/editor/EditorPane";
import { fileIconUrl } from "@/modules/explorer/lib/iconResolver";
import { listenFsChanged, parentDir, watchAdd, watchRemove } from "@/modules/explorer/lib/watch";
import { toolPaneHandle } from "@/modules/tools/paneHandle";
import { CONTEXT, hiddenLines, type MultiFile, summaryOf } from "./model";
import { multiDocFor } from "./store";

type Props = { path: string; onDirtyChange?: (dirty: boolean) => void };

const key = (p: string) => p.replace(/\\/g, "/").toLowerCase();
/** About as tall as the file will be, so the list doesn't jump as files load. */
const roughHeight = (f: MultiFile) => {
  const last = Math.max(...f.spans.map((s) => s.to));
  const hidden = hiddenLines(f.spans, last).reduce((n, h) => n + h.to - h.from + 1, 0);
  return Math.min(4000, (last - hidden + CONTEXT) * 20 + 40);
};
const button = "rounded px-2 py-0.5 text-[11.5px] text-muted-foreground hover:bg-accent/50 hover:text-foreground disabled:opacity-40";

interface SectionProps {
  file: MultiFile;
  root: string | null;
  closed: boolean;
  dirty: boolean;
  onToggle: (path: string) => void;
  onDirty: (path: string, dirty: boolean) => void;
  register: (path: string, h: EditorPaneHandle | null) => void;
}

const Section = memo(function Section({ file, root, closed, dirty, onToggle, onDirty, register }: SectionProps) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const rel = root && key(file.path).startsWith(`${key(root).replace(/\/+$/, "")}/`) ? file.path.replace(/\\/g, "/").slice(root.replace(/[\\/]+$/, "").length + 1) : file.path.replace(/\\/g, "/");
  const cut = rel.lastIndexOf("/");
  const name = rel.slice(cut + 1);
  const icon = fileIconUrl(name);

  // An editor is only made once its file comes near the screen.
  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  const ref = useCallback((h: EditorPaneHandle | null) => register(file.path, h), [register, file.path]);
  const onDirtyChange = useCallback((d: boolean) => onDirty(file.path, d), [onDirty, file.path]);

  return (
    <section ref={box} data-multi-file={rel} className="border-b border-border/50">
      <header className="sticky top-0 z-20 flex h-8 items-center gap-1.5 border-b border-border/40 bg-background px-2 text-[12px]">
        <button type="button" onClick={() => onToggle(file.path)} aria-expanded={!closed} title={closed ? "Show" : "Fold"} className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent/50">
          <HugeiconsIcon icon={closed ? ArrowRight01Icon : ArrowDown01Icon} size={12} strokeWidth={2} />
        </button>
        {icon && <img src={icon} alt="" className="size-3.5 shrink-0" />}
        <button type="button" onClick={() => app().openFile(file.path, file.spans[0].from)} title={`Open ${rel}`} className="flex min-w-0 items-baseline gap-2 hover:underline">
          <span className="shrink-0 font-medium">{name}</span>
          {cut > 0 && <span className="truncate text-[11px] text-muted-foreground">{rel.slice(0, cut)}</span>}
        </button>
        {dirty && <span className="size-1.5 shrink-0 rounded-full bg-foreground/70" title="Unsaved changes" />}
      </header>
      {/* Folding hides the editor rather than closing it: it may hold unsaved text. */}
      <div className={closed ? "hidden" : undefined} style={near ? undefined : { height: roughHeight(file) }}>
        {near && <EditorPane ref={ref} path={file.path} spans={file.spans} onDirtyChange={onDirtyChange} />}
      </div>
    </section>
  );
});

export const MultiPane = forwardRef<EditorPaneHandle, Props>(function MultiPane({ path, onDirtyChange }, ref) {
  const doc = useMemo(() => multiDocFor(path), [path]);
  const box = useRef<HTMLDivElement>(null);
  const panes = useRef(new Map<string, EditorPaneHandle>());
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const register = useCallback((p: string, h: EditorPaneHandle | null) => void (h ? panes.current.set(p, h) : panes.current.delete(p)), []);
  const onDirty = useCallback((p: string, d: boolean) => {
    setDirty((s) => {
      if (s.has(p) === d) return s;
      const n = new Set(s);
      if (d) n.add(p);
      else n.delete(p);
      return n;
    });
  }, []);
  const onToggle = useCallback((p: string) => setClosed((s) => (s.has(p) ? new Set([...s].filter((x) => x !== p)) : new Set([...s, p]))), []);

  const anyDirty = dirty.size > 0;
  useEffect(() => onDirtyChange?.(anyDirty), [anyDirty, onDirtyChange]);

  const saveAll = useCallback(async () => {
    for (const p of dirtyRef.current) await panes.current.get(p)?.save();
  }, []);

  /** The file the cursor is in, else the first one. */
  const current = useCallback(() => {
    const at = document.activeElement?.closest<HTMLElement>("[data-multi-file]");
    const i = at && box.current?.contains(at) ? [...box.current.querySelectorAll("[data-multi-file]")].indexOf(at) : -1;
    const file = doc?.files[Math.max(0, i)];
    if (i >= 0) lastRef.current = file?.path ?? null;
    return panes.current.get(lastRef.current ?? file?.path ?? "");
  }, [doc]);
  const lastRef = useRef<string | null>(null);

  useImperativeHandle(
    ref,
    () =>
      toolPaneHandle(path, {
        save: saveAll,
        focus: () => current()?.focus(),
        getSelection: () => current()?.getSelection() ?? null,
        undo: () => current()?.undo(),
        redo: () => current()?.redo(),
        openFindReplace: () => current()?.openFindReplace(),
        toggleBlame: () => current()?.toggleBlame(),
        setQuery: (q, flags) => {
          for (const p of panes.current.values()) p.setQuery(q, flags);
        },
        clearQuery: () => {
          for (const p of panes.current.values()) p.clearQuery();
        },
        findNext: () => current()?.findNext(),
        findPrevious: () => current()?.findPrevious(),
      }),
    [path, saveAll, current],
  );

  // Files changed by something else, as for any open file.
  useEffect(() => {
    if (!doc) return;
    const dirs = [...new Set(doc.files.map((f) => parentDir(f.path)))];
    watchAdd(dirs);
    const byKey = new Map(doc.files.map((f) => [key(f.path), f.path]));
    const reload = (p: string) => {
      const mine = byKey.get(key(p));
      if (mine) panes.current.get(mine)?.reload();
    };
    const stops = [
      listenFsChanged((paths) => paths.forEach(reload)),
      getCurrentWebviewWindow().listen<{ path: string; source?: string }>("fs:file-written", (e) => {
        if (e.payload.source !== "editor") reload(e.payload.path);
      }),
    ];
    return () => {
      watchRemove(dirs);
      for (const s of stops) void s.then((stop) => stop()).catch(() => {});
    };
  }, [doc]);

  if (!doc) return <p className="flex h-full items-center justify-center px-6 text-center text-[12px] text-muted-foreground">These results are no longer kept. Search again to open them together.</p>;

  return (
    <div
      className="flex h-full flex-col"
      data-multi-pane
      onKeyDownCapture={(e) => {
        // Save every file here, not just the one with the cursor.
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
          e.preventDefault();
          e.stopPropagation();
          void saveAll();
        }
      }}
      onFocusCapture={() => void current()}
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/60 px-3 text-[12px]">
        <span className="truncate font-medium" title={doc.title}>
          {doc.title}
        </span>
        <span className="shrink-0 text-muted-foreground">{summaryOf(doc)}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {doc.files.length > 1 && (
            <button type="button" className={button} onClick={() => setClosed(closed.size ? new Set() : new Set(doc.files.map((f) => f.path)))}>
              {closed.size ? "Unfold all" : "Fold all"}
            </button>
          )}
          <button type="button" className={button} disabled={!anyDirty} onClick={() => void saveAll()} title="Save every changed file here (Ctrl+S)" data-multi-save>
            {anyDirty ? `Save ${dirty.size} file${dirty.size === 1 ? "" : "s"}` : "Saved"}
          </button>
        </span>
      </div>
      <div ref={box} className="min-h-0 flex-1 overflow-auto pb-[30vh]">
        {doc.files.map((f) => (
          <Section key={f.path} file={f} root={doc.root} closed={closed.has(f.path)} dirty={dirty.has(f.path)} onToggle={onToggle} onDirty={onDirty} register={register} />
        ))}
      </div>
    </div>
  );
});
