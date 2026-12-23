// The Problems sidebar view: what is wrong anywhere in the project, by file.

import { AiMagicIcon, AlertCircleIcon, ArrowDown01Icon, ArrowRight01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMemo, useState } from "react";
import { app } from "@/app/appBridge";
import { editProblems } from "@/modules/multi/actions";
import { PanelState } from "@/components/ui/panel-state";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { sendToAi } from "@/modules/ai/lib/sendToAi";
import type { Severity } from "@/modules/diagnostics";
import { checkCommandFor, checkProject, showProblems, useProjectCheck } from "./check";
import { byFile, countProblems, dropReported, type FileProblems, type Problem, problemsText, useProblems } from "./store";

const TONE: Record<Severity, string> = { error: "text-red-600 dark:text-red-400", warning: "text-amber-600 dark:text-amber-400", info: "text-sky-600 dark:text-sky-400", hint: "text-muted-foreground" };
const MARK: Record<Severity, string> = { error: "✕", warning: "!", info: "i", hint: "·" };
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
const folder = (p: string, root: string | null) => {
  const s = p.replace(/\\/g, "/");
  const r = root?.replace(/\\/g, "/").replace(/\/$/, "");
  const rel = r && s.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? s.slice(r.length + 1) : s;
  return rel.split("/").slice(0, -1).join("/");
};

function useFiles(): FileProblems[] {
  const s = useProblems();
  return useMemo(() => byFile(s), [s]);
}

function askAi(files: readonly FileProblems[], prompt: string) {
  sendToAi({ name: "problems", text: problemsText(files, app().workspaceRoot()), prompt });
}

function Row({ p, reported }: { p: Problem; reported: boolean }) {
  return (
    <div className="group flex items-start gap-1.5 py-0.5 pl-6 pr-2 text-[11.5px] hover:bg-muted/50" data-problem={p.severity}>
      <span className={cn("mt-px w-3 shrink-0 text-center text-[10px] font-bold", TONE[p.severity])}>{MARK[p.severity]}</span>
      <button type="button" className="min-w-0 flex-1 text-left" title={`${p.message}\n${p.source}`} onClick={() => app().openFile(p.path, p.line, p.column)}>
        <span className="line-clamp-2 break-words">{p.message}</span>
        <span className="text-[10.5px] text-muted-foreground">
          line {p.line}
          {p.source ? ` · ${p.source}` : ""}
        </span>
      </button>
      <span className="flex shrink-0 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
        <button type="button" title="Fix with AI" className="p-0.5 text-muted-foreground hover:text-foreground" onClick={() => askAi([{ path: p.path, problems: [p] }], "Fix the attached problem. Find its cause rather than silencing it.")}>
          <HugeiconsIcon icon={AiMagicIcon} size={12} />
        </button>
        {reported && (
          <button type="button" title="Dismiss" className="p-0.5 text-muted-foreground hover:text-foreground" onClick={() => dropReported(new Set([p]))}>
            <HugeiconsIcon icon={Cancel01Icon} size={12} />
          </button>
        )}
      </span>
    </div>
  );
}

const LEVELS = [
  ["errors", "Errors", ["error"]],
  ["warnings", "Warnings", ["warning"]],
  ["notes", "Notes", ["info", "hint"]],
] as const;

export function ProblemsPanel() {
  const files = useFiles();
  const reports = useProblems((s) => s.reports);
  const running = useProjectCheck((s) => s.running);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const root = app().workspaceRoot();
  const counts = countProblems(files);
  const reported = useMemo(() => new Set(reports.flatMap((r) => r.problems)), [reports]);
  const q = query.trim().toLowerCase();
  const hidden = LEVELS.filter(([id]) => off.has(id)).flatMap(([, , s]) => s as readonly string[]);
  const shown = files
    .map((f) => ({ ...f, problems: f.problems.filter((p) => !hidden.includes(p.severity) && (!q || `${p.message} ${p.source} ${f.path}`.toLowerCase().includes(q))) }))
    .filter((f) => f.problems.length);
  const flip = (set: ReadonlySet<string>, k: string) => {
    const n = new Set(set);
    if (!n.delete(k)) n.add(k);
    return n;
  };
  const command = checkCommandFor(root);
  return (
    <div className="flex h-full min-h-0 flex-col" data-problems-panel>
      <div className="flex items-center gap-1 px-3 pb-1.5 pt-2.5">
        <span className="flex-1 text-[12px] font-medium">Problems</span>
        {shown.length > 0 && (
          <button type="button" onClick={() => editProblems(shown.flatMap((f) => f.problems))} className="rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground" title="Edit the lines with these problems together in one tab">
            Edit all
          </button>
        )}
        {shown.length > 0 && (
          <button type="button" onClick={() => askAi(shown, "Fix the attached problems. Find their causes rather than silencing them, and check the result.")} className="rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground" title="Hand the problems listed here to the AI">
            Fix with AI
          </button>
        )}
        <button type="button" disabled={!!running} onClick={() => void checkProject()} onContextMenu={(e) => (e.preventDefault(), void checkProject(true))} title={running ? `Running ${running}` : command ? `Run ${command} (right-click to change it)` : "Find problems in files that aren't open too"} className="rounded-md bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/20 disabled:opacity-60" data-problems-check>
          {running ? "Checking…" : "Check project"}
        </button>
      </div>
      <div className="flex items-center gap-1 px-2 pb-1.5">
        {LEVELS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={!off.has(id)} onClick={() => setOff((s) => flip(s, id))} className={cn("shrink-0 rounded-md border px-1.5 py-0.5 text-[10.5px] tabular-nums", off.has(id) ? "border-transparent text-muted-foreground line-through" : "border-border/60 bg-muted/40")}>
            {counts[id]} {label}
          </button>
        ))}
      </div>
      {files.length > 0 && <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter…" aria-label="Filter problems" className="mx-2 mb-1.5 h-7 rounded-md border border-border/50 bg-transparent px-2 text-[11.5px] outline-none focus:border-primary/50" />}
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {shown.length === 0 ? (
          <PanelState icon={AlertCircleIcon} title={files.length ? "Nothing matches" : "No problems found"}>
            {files.length ? "Change the filter to see the rest." : "Open files are checked as you type. “Check project” runs your type checker, linter or compiler over everything."}
          </PanelState>
        ) : (
          shown.map((f) => {
            const isClosed = closed.has(f.path);
            return (
              <div key={f.path}>
                <button type="button" aria-expanded={!isClosed} onClick={() => setClosed((s) => flip(s, f.path))} title={f.path} className="flex w-full items-center gap-1 px-2 py-1 text-left text-[11.5px] hover:bg-muted/40">
                  <HugeiconsIcon icon={isClosed ? ArrowRight01Icon : ArrowDown01Icon} size={11} className="shrink-0 text-muted-foreground" />
                  <span className="shrink-0 font-medium">{base(f.path)}</span>
                  <span className="min-w-0 flex-1 truncate text-[10.5px] text-muted-foreground">{folder(f.path, root)}</span>
                  <span className="shrink-0 text-[10.5px] tabular-nums text-muted-foreground">{f.problems.length}</span>
                </button>
                {!isClosed && f.problems.map((p, i) => <Row key={`${p.line}:${p.column}:${i}`} p={p} reported={reported.has(p)} />)}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function useProblemCounts() {
  return countProblems(useFiles());
}

/** Errors and warnings in the status bar; hidden while there are none. */
export function ProblemsPill() {
  const { errors, warnings } = useProblemCounts();
  if (!errors && !warnings) return null;
  const say = [errors && `${errors} ${errors === 1 ? "error" : "errors"}`, warnings && `${warnings} ${warnings === 1 ? "warning" : "warnings"}`].filter(Boolean).join(", ");
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" onClick={showProblems} aria-label={`${say}: show problems`} className="flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 tabular-nums hover:bg-muted" data-problems-pill>
          {errors > 0 && <span className={TONE.error}>✕ {errors}</span>}
          {warnings > 0 && <span className={TONE.warning}>! {warnings}</span>}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-[11px]">
        {say}
      </TooltipContent>
    </Tooltip>
  );
}
