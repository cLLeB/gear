// The sidebar's Search view: find text across the workspace, with match
// case, whole word and regex toggles, filters, and results grouped by file
// that open at their line. The replace box shows every change in place first.

import { ArrowDown01Icon, ArrowRight01Icon, Cancel01Icon, RefreshIcon, ReplaceAllIcon, ReplaceIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { editSearchResults } from "@/modules/multi/actions";
import { fileIconUrl } from "@/modules/explorer/lib/iconResolver";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { cn } from "@/lib/utils";
import { confirmPick } from "@/modules/quick-pick";
import { buildQuery, type FileGroup, groupHits, matchRanges } from "./query";
import { lineMatches, type Replacement } from "./replace";
import { MAX_RESULTS, replaceHits, runSearch } from "./search";
import { type SearchState, useSearchStore } from "./store";

export type SearchPanelHandle = { focus: () => void };

const toggle = "rounded px-1 py-0.5 font-mono text-[10.5px] leading-none";
const DEBOUNCE_MS = 250;
const set = (patch: Partial<SearchState>) => useSearchStore.setState(patch);
const hitKey = (path: string, line: number) => `${path}:${line}`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function Highlighted({ text, matcher, replacement }: { text: string; matcher: RegExp; replacement: Replacement | null }) {
  const line = text.replace(/\r$/, "").replace(/\t/g, "  ");
  const ranges = replacement ? lineMatches(line, replacement).map((m) => [m.from, m.to, m.insert] as const) : matchRanges(line, matcher).map(([f, t]) => [f, t, null] as const);
  // Keep the first match in view in a narrow sidebar: trim leading text.
  const start = ranges.length && ranges[0][0] > 16 ? ranges[0][0] - 10 : 0;
  const parts: React.ReactNode[] = [];
  let at = start;
  for (const [s, e, insert] of ranges.slice(0, 20)) {
    if (e <= start) continue;
    if (s > at) parts.push(line.slice(at, s));
    const found = line.slice(Math.max(s, start), e);
    parts.push(
      insert === null ? (
        <mark key={s} className="rounded-sm bg-amber-400/35 text-foreground">
          {found}
        </mark>
      ) : (
        <span key={s}>
          <del className="rounded-sm bg-red-500/20 text-muted-foreground decoration-red-500/70">{found}</del>
          {insert && <ins className="rounded-sm bg-emerald-500/25 text-foreground no-underline">{insert.replace(/\n/g, "\u21b5")}</ins>}
        </span>
      ),
    );
    at = e;
  }
  parts.push(line.slice(at, at + 200));
  return (
    <>
      {start > 0 && "\u2026"}
      {parts}
    </>
  );
}

function RowAction({ label, icon, onClick }: { label: string; icon: IconSvgElement; onClick: () => void }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:text-foreground"
    >
      <HugeiconsIcon icon={icon} size={11} strokeWidth={2} />
    </button>
  );
}

/** Row buttons, shown over the row's end on hover or keyboard focus. */
const actions = "absolute inset-y-0 right-1 flex items-center gap-0.5 rounded bg-popover px-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100";

export const SearchPanel = forwardRef<SearchPanelHandle, { rootPath: string | null }>(function SearchPanel({ rootPath }, ref) {
  const { opts, include, exclude, replaceOpen, replace, preserveCase, result, collapsed, dismissed, undo } = useSearchStore();
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const runId = useRef(0);

  useImperativeHandle(ref, () => ({ focus: () => (inputRef.current?.focus(), inputRef.current?.select()) }), []);

  const query = useMemo(() => buildQuery(opts), [opts]);

  const run = useCallback(() => {
    if (!rootPath || !query || "error" in query) return;
    const id = ++runId.current;
    setBusy(true);
    setError(null);
    return runSearch(rootPath, query, include, exclude)
      .then((r) => id === runId.current && set({ result: r }))
      .catch((e) => id === runId.current && setError(String(e)))
      .finally(() => id === runId.current && setBusy(false));
  }, [query, include, exclude, rootPath]);

  useEffect(() => {
    if (!rootPath || !query || "error" in query) {
      runId.current++;
      setBusy(false);
      set({ result: null });
      setError(query && "error" in query ? query.error : null);
      return;
    }
    const t = setTimeout(() => {
      set({ dismissed: new Set() });
      void run();
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query, rootPath, run]);

  const groups = useMemo(() => {
    if (!result) return [];
    return groupHits(result.hits.filter((h) => !dismissed.has(h.path) && !dismissed.has(hitKey(h.path, h.line))));
  }, [result, dismissed]);
  const shown = groups.reduce((n, g) => n + g.hits.length, 0);
  const matcher = query && !("error" in query) ? query.matcher : null;
  const replacement = useMemo<Replacement | null>(
    () => (replaceOpen && matcher ? { matcher, regex: opts.regex, template: replace, preserveCase } : null),
    [replaceOpen, matcher, opts.regex, replace, preserveCase],
  );

  const dismiss = (key: string) => set({ dismissed: new Set([...dismissed, key]) });

  const undoLast = async (u: NonNullable<typeof undo>) => {
    set({ undo: null });
    const left = await u.run();
    if (left.length) toast.warning("Some files were not put back, because they changed since", { description: left.map((p) => p.split(/[\\/]/).pop()).join(", ") });
    else toast.success("Replacement undone");
    void run();
  };

  const apply = async (targets: FileGroup[]) => {
    if (!replacement || !targets.length || replacing) return;
    setReplacing(true);
    try {
      const r = await replaceHits(targets, replacement);
      if (r.kind === "failed") toast.error("Nothing was replaced", { description: r.why });
      else if (r.kind === "none") toast.info(r.stale ? "Those lines have changed since the search. Searching again." : "Nothing to replace");
      else {
        const label = `${plural(r.count, "replacement")} in ${plural(r.paths.length, "file")}`;
        const u = { label, run: r.undo };
        set({ undo: u });
        const notes = [
          r.unsaved.length || r.justHere ? "Files with unsaved changes were changed in the editor and not saved." : "",
          r.stale ? `${plural(r.stale, "line")} had changed since the search and ${r.stale === 1 ? "was" : "were"} left alone.` : "",
        ].filter(Boolean);
        toast.success(label, { description: notes.join(" ") || undefined, duration: 10_000, action: { label: "Undo", onClick: () => useSearchStore.getState().undo === u && void undoLast(u) } });
      }
      await run();
    } finally {
      setReplacing(false);
    }
  };

  const replaceAll = async () => {
    if (result?.truncated && !(await confirmPick(`Only the first ${MAX_RESULTS} lines found are listed`, `Replace in the ${plural(shown, "line")} listed`, "Replace again afterwards for the rest, or narrow the search with a filter."))) return;
    await apply(groups);
  };

  const flag = (key: "matchCase" | "wholeWord" | "regex", label: string, short: string) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={opts[key]}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => set({ opts: { ...opts, [key]: !opts[key] } })}
      className={cn(toggle, opts[key] ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}
      data-search-flag={key}
    >
      {short}
    </button>
  );

  const filter = (key: "include" | "exclude", placeholder: string) => (
    <input
      value={key === "include" ? include : exclude}
      onChange={(e) => set(key === "include" ? { include: e.target.value } : { exclude: e.target.value })}
      placeholder={placeholder}
      aria-label={key === "include" ? "Files to include" : "Files to exclude"}
      spellCheck={false}
      className="h-6 w-full rounded-md border border-border/60 bg-transparent px-2 text-[11.5px] outline-none focus:border-primary/60"
      data-search-filter={key}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col text-[12px]" data-search-panel>
      <div className="flex h-9 shrink-0 items-center justify-between px-3 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
        Search
        {result && <RowAction label="Search again" icon={RefreshIcon} onClick={() => void run()} />}
      </div>
      <div className="space-y-1.5 px-2 pb-2">
        <div className="flex gap-1">
          <button
            type="button"
            title={replaceOpen ? "Hide replace" : "Replace"}
            aria-label={replaceOpen ? "Hide replace" : "Show replace"}
            aria-expanded={replaceOpen}
            onClick={() => set({ replaceOpen: !replaceOpen })}
            className="flex w-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            data-search-replace-toggle
          >
            <HugeiconsIcon icon={replaceOpen ? ArrowDown01Icon : ArrowRight01Icon} size={11} strokeWidth={2} />
          </button>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="relative">
              <HugeiconsIcon icon={Search01Icon} size={13} strokeWidth={1.75} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={inputRef}
                value={opts.text}
                onChange={(e) => set({ opts: { ...opts, text: e.target.value } })}
                onKeyDown={(e) => {
                  if (e.key === "Escape") set({ opts: { ...opts, text: "" } });
                  else if (e.key === "Enter") void run();
                }}
                placeholder="Search in files"
                aria-label="Search in files"
                spellCheck={false}
                className={cn("h-7 w-full rounded-md border border-border/60 bg-muted/50 pr-[78px] pl-7 text-[12.5px] outline-none focus:border-primary/60", error && "border-destructive/60 text-destructive")}
                data-search-input
              />
              <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5">
                {flag("matchCase", "Match case", "Aa")}
                {flag("wholeWord", "Whole word", "ab")}
                {flag("regex", "Regular expression", ".*")}
              </div>
            </div>
            {replaceOpen && (
              <div className="flex gap-1">
                <div className="relative min-w-0 flex-1">
                  <input
                    value={replace}
                    onChange={(e) => set({ replace: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void replaceAll();
                    }}
                    placeholder={opts.regex ? "Replace: $1, $&, \\U\u2026" : "Replace with"}
                    aria-label="Replace with"
                    spellCheck={false}
                    className="h-7 w-full rounded-md border border-border/60 bg-muted/50 pr-8 pl-2 text-[12.5px] outline-none focus:border-primary/60"
                    data-search-replace
                  />
                  <button
                    type="button"
                    title="Keep the case of each match"
                    aria-label="Keep the case of each match"
                    aria-pressed={preserveCase}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => set({ preserveCase: !preserveCase })}
                    className={cn(toggle, "absolute top-1/2 right-1 -translate-y-1/2", preserveCase ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}
                    data-search-flag="preserveCase"
                  >
                    AB
                  </button>
                </div>
                <button
                  type="button"
                  title="Replace all (Ctrl/Cmd+Enter)"
                  aria-label="Replace all"
                  disabled={!shown || replacing || busy}
                  onClick={() => void replaceAll()}
                  className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                  data-search-replace-all
                >
                  <HugeiconsIcon icon={ReplaceAllIcon} size={14} strokeWidth={1.75} />
                </button>
              </div>
            )}
          </div>
        </div>
        {filter("include", "Files to include, e.g. src, *.ts")}
        {filter("exclude", "Files to exclude, e.g. dist, *.test.ts")}
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground" data-search-summary>
          <span className="min-w-0">
            {error
              ? error
              : replacing
                ? "Replacing\u2026"
                : busy && !result
                  ? "Searching\u2026"
                  : result
                    ? shown
                      ? `${shown}${result.truncated ? "+" : ""} line${shown === 1 ? "" : "s"} in ${plural(groups.length, "file")}`
                      : "No results"
                    : rootPath
                      ? ""
                      : "Open a folder to search it"}
          </span>
          <span className="flex shrink-0 gap-2">
            {undo && (
              <button type="button" className="text-primary hover:underline" title={`Undo ${undo.label}`} onClick={() => void undoLast(undo)} data-search-undo>
                Undo replace
              </button>
            )}
            {groups.length > 0 && (
              <button type="button" className="hover:text-foreground" title="Edit these results together, with the lines around them" onClick={editSearchResults} data-search-together>
                Edit all
              </button>
            )}
            {groups.length > 1 && (
              <button type="button" className="hover:text-foreground" onClick={() => set({ collapsed: collapsed.size ? new Set() : new Set(groups.map((g) => g.path)) })}>
                {collapsed.size ? "Expand all" : "Collapse all"}
              </button>
            )}
          </span>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto pb-2">
        {matcher &&
          groups.map((g) => {
            const open = !collapsed.has(g.path);
            const file = g.rel.split("/").pop() ?? g.rel;
            const dir = g.rel.includes("/") ? g.rel.slice(0, g.rel.lastIndexOf("/")) : "";
            const icon = fileIconUrl(file);
            return (
              <div key={g.path} data-search-file={g.rel}>
                <div className="group relative">
                  <button
                    type="button"
                    className="flex w-full items-center gap-1 px-2 py-0.5 text-left hover:bg-accent/50"
                    onClick={() => set({ collapsed: open ? new Set([...collapsed, g.path]) : new Set([...collapsed].filter((x) => x !== g.path)) })}
                    title={g.rel}
                    aria-expanded={open}
                  >
                    <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={11} strokeWidth={2} className="shrink-0 text-muted-foreground" />
                    {icon ? <img src={icon} alt="" className="size-3.5 shrink-0" /> : null}
                    <span className="truncate font-medium">{file}</span>
                    {dir && <span className="truncate text-[10.5px] text-muted-foreground">{dir}</span>}
                    <span className="ml-auto shrink-0 rounded bg-muted px-1 text-[10px] tabular-nums text-muted-foreground">{g.hits.length}</span>
                  </button>
                  <span className={actions}>
                    {replacement && <RowAction label="Replace in this file" icon={ReplaceAllIcon} onClick={() => void apply([g])} />}
                    <RowAction label="Leave this file out" icon={Cancel01Icon} onClick={() => dismiss(g.path)} />
                  </span>
                </div>
                {open &&
                  g.hits.map((h) => (
                    <div key={h.line} className="group relative">
                      <button
                        type="button"
                        className="flex w-full items-baseline gap-2 py-0.5 pr-2 pl-6 text-left hover:bg-accent/50"
                        onClick={() => app().openFile(h.path, h.line)}
                        title={`${g.rel}:${h.line}`}
                        data-search-hit={h.line}
                      >
                        <span className="w-7 shrink-0 text-right font-mono text-[10px] text-muted-foreground tabular-nums">{h.line}</span>
                        <span className="min-w-0 truncate font-mono text-[11.5px]">
                          <Highlighted text={h.text} matcher={matcher} replacement={replacement} />
                        </span>
                      </button>
                      <span className={actions}>
                        {replacement && <RowAction label="Replace on this line" icon={ReplaceIcon} onClick={() => void apply([{ ...g, hits: [h] }])} />}
                        <RowAction label="Leave this line out" icon={Cancel01Icon} onClick={() => dismiss(hitKey(h.path, h.line))} />
                      </span>
                    </div>
                  ))}
              </div>
            );
          })}
      </div>
    </div>
  );
});
