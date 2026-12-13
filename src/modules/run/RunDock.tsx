import {
  AlertCircleIcon,
  ArrowDown01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Copy01Icon,
  Delete02Icon,
  Loading03Icon,
  ArrowExpand01Icon,
  ArrowShrink02Icon,
  MoreHorizontalIcon,
  PlayIcon,
  Refresh01Icon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { listen } from "@tauri-apps/api/event";
import type { SearchAddon } from "@xterm/addon-search";
import { type ComponentProps, type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/toolkit/pathUtils";
import { DEFAULT_SPACE_ID, type Tab, type TerminalTab } from "@/modules/tabs";
import {
  interruptLeaf,
  isLeafCommandRunning,
  leafHasForegroundProcess,
  leafTerminal,
  submitToLeaf,
  onTerminalCommandFinished,
  TerminalStack,
  type TerminalPaneHandle,
} from "@/modules/terminal";
import { explainExitCode } from "@/modules/tools/references";
import { toast } from "sonner";
import { writeTerminalClipboard } from "@/modules/terminal/lib/terminalClipboard";
import { serializeLeaf } from "@/modules/terminal/lib/useTerminalSession";
import { problemsFromOutput, setRunProblems } from "./lib/runProblems";
import { crashNote, formatExitCode, MIN_DOCK_HEIGHT, type RepeatOptions, type RunRecord, runOutputText, useRunDock } from "./lib/runDock";
import { quickPick } from "@/modules/quick-pick";
import { app } from "@/app/appBridge";
import { native } from "@/modules/ai/lib/native";
import { quoteShellPath } from "@/modules/terminal/lib/quoteShellPath";
import { missingNodeModule, missingPythonModule, nodeInstall, pythonInstall } from "./lib/missingPackage";
import { programOf } from "./lib/selection";

type Props = {
  tabs: Tab[];
  spaceId: string;
  registerHandle: (leafId: number, handle: TerminalPaneHandle | null) => void;
  onSearchReady: (leafId: number, addon: SearchAddon) => void;
  onCwd: (leafId: number, cwd: string) => void;
  onExit: (leafId: number, code: number) => void;
  onFocusLeaf: (tabId: number, leafId: number) => void;
  onRerun: (file: string, repeat?: RepeatOptions) => void;
  /** Ends the run terminal's shell and closes it. */
  onKill: (tabId: number) => void;
};

/** Saves that never trigger a rerun: build output, dependencies, git internals, logs. */
const IGNORED_SAVES = /[\\/](node_modules|target|dist|build|\.git)[\\/]|\.log$/;

const isRunTab = (t: Tab): t is TerminalTab => t.kind === "terminal" && t.run === true;

function formatDuration(ms: number | null): string {
  if (ms === null) return "";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  const m = Math.floor(ms / 60_000);
  return `${m}m ${Math.round((ms % 60_000) / 1000)}s`;
}

function StatusChip({ run }: { run: RunRecord | undefined }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (run?.status !== "running") return;
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [run?.status]);
  if (!run) return null;
  if (run.status === "running") {
    return (
      <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-muted-foreground" aria-live="polite">
        <HugeiconsIcon icon={Loading03Icon} size={12} className="animate-spin" />
        Running · {formatDuration(Date.now() - run.startedAt)}
      </span>
    );
  }
  if (run.status === "stopped") {
    return <span className="shrink-0 whitespace-nowrap text-[11px] text-amber-500" aria-live="polite">Stopped · {formatDuration(run.durationMs)}</span>;
  }
  const ok = run.exitCode === 0;
  const unknown = run.exitCode === null;
  const note = crashNote(run.exitCode);
  const meaning = !ok && !unknown ? explainExitCode(run.exitCode as number) : undefined;
  return (
    <span
      className={cn("flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px]", unknown ? "text-muted-foreground" : ok ? "text-emerald-500" : "text-red-500")}
      title={meaning}
      aria-live="polite"
    >
      <HugeiconsIcon icon={ok || unknown ? CheckmarkCircle02Icon : AlertCircleIcon} size={12} />
      {unknown ? "Finished" : ok ? "Exited 0" : `Exited ${formatExitCode(run.exitCode as number)}`}
      {note && <span className="truncate">· {note}</span>}
      {run.durationMs !== null && ` · ${formatDuration(run.durationMs)}`}
    </span>
  );
}

async function copyOutput(run: RunRecord | undefined): Promise<void> {
  if (!run) return;
  const text = runOutputText(serializeLeaf(run.leafId, "text") ?? "", run.command);
  if (!text.trim()) return void toast.info("The run printed nothing");
  await writeTerminalClipboard(text);
  const count = text.split("\n").length;
  toast.success(`Copied ${count} line${count === 1 ? "" : "s"} of output`);
}

/** Pick a recent run (any file, with the arguments or input it had) and run it again. */
async function pickFromHistory(onRerun: (file: string, repeat?: RepeatOptions) => void): Promise<void> {
  const history = useRunDock.getState().history;
  const pick = await quickPick(
    history.map((h) => ({
      label: `${h.status === "stopped" ? "■" : h.exitCode === 0 || h.exitCode === null ? "✓" : "✗"} ${basename(h.file)}${h.args ? ` ${h.args}` : ""}`,
      description: `${h.label} · ${h.status === "stopped" ? "stopped" : h.exitCode === null ? "finished" : `exit ${h.exitCode}`}${h.durationMs !== null ? ` · ${formatDuration(h.durationMs)}` : ""} · ${new Date(h.finishedAt).toLocaleTimeString()}`,
      keywords: [h.file],
      value: h,
    })),
    { title: "Run again", emptyText: "Nothing has run yet" },
  );
  if (pick) onRerun(pick.file, pick.repeat);
}

/** A failed run that couldn't import a package: work out the install command for its environment. */
async function suggestInstall(run: RunRecord, output: string): Promise<void> {
  const py = missingPythonModule(output);
  if (py) {
    const program = programOf(run.command, quoteShellPath(basename(run.file)));
    if (program) useRunDock.getState().setInstall(run.leafId, pythonInstall(py, program.replace(/^& /, "")));
    return;
  }
  const pkg = missingNodeModule(output);
  if (!pkg) return;
  const root = app().workspaceRoot() ?? run.file.replace(/[\\/][^\\/]*$/, "");
  const names = (await native.readDirAll(root).catch(() => [])).map((e) => e.name);
  useRunDock.getState().setInstall(run.leafId, nodeInstall(pkg, names));
}

const NL = "\n";

/** The failed run's output (its last 150 lines) to the AI error explainer. */
async function explainRun(run: RunRecord): Promise<void> {
  const text = runOutputText(serializeLeaf(run.leafId, "text") ?? "", run.command);
  if (!text.trim()) return void toast.info("The run printed nothing to explain");
  const { explainErrorText } = await import("@/modules/ai/tools/aiActions");
  const tail = text.split(NL).slice(-150).join(NL);
  await explainErrorText([`Ran: ${run.command}`, `Exit code: ${run.exitCode}`, "", tail].join(NL));
}

/** Hand the failed run to the AI panel agent, which can edit files to fix it. */
async function fixRun(run: RunRecord): Promise<void> {
  const text = runOutputText(serializeLeaf(run.leafId, "text") ?? "", run.command);
  const { sendToAi, fixPrompt } = await import("@/modules/ai/lib/sendToAi");
  const { tail } = await import("@/modules/ai/lib/attachSources");
  sendToAi({ name: "run output", text: `$ ${run.command}   (exit ${run.exitCode ?? "?"})${NL}${tail(text || "(no output)")}`, prompt: fixPrompt(run.command, run.exitCode), send: true });
}

function IconButton({ label, icon, ...rest }: { label: string; icon: ComponentProps<typeof HugeiconsIcon>["icon"] } & ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="icon" aria-label={label} title={label} className="size-6 rounded-md" {...rest}>
      <HugeiconsIcon icon={icon} size={13} strokeWidth={2} />
    </Button>
  );
}

/**
 * Output of "Run file", docked under the editor: one real terminal per space
 * (so input(), colours and Ctrl+C all work), with the run's state and the
 * controls that matter while iterating.
 */
export function RunDock({ tabs, spaceId, registerHandle, onSearchReady, onCwd, onExit, onFocusLeaf, onRerun, onKill }: Props) {
  const open = useRunDock((s) => s.open);
  const height = useRunDock((s) => s.height);
  const maximized = useRunDock((s) => s.maximized);
  const run = useRunDock((s) => s.runs[spaceId]);
  const runTabs = useMemo(() => tabs.filter(isRunTab), [tabs]);
  const current = runTabs.find((t) => (t.spaceId ?? DEFAULT_SPACE_ID) === spaceId && !t.cold);
  const rootRef = useRef<HTMLDivElement>(null);

  // Run state follows the shell's own report of each command finishing.
  useEffect(
    () =>
      onTerminalCommandFinished((cmd) => {
        const before = Object.values(useRunDock.getState().runs).find((r) => r.leafId === cmd.leafId && r.status === "running");
        useRunDock.getState().commandFinished(cmd.leafId, cmd.exitCode, cmd.durationMs, cmd.output);
        const after = before && Object.values(useRunDock.getState().runs).find((r) => r.leafId === cmd.leafId);
        // The run itself just ended (not its cd or env line): show its errors in the editor.
        if (before && after && after.status !== "running" && cmd.output) setRunProblems(problemsFromOutput(cmd.output, cmd.cwd));
        if (before && after && after.status === "done" && after.exitCode !== 0 && cmd.output) void suggestInstall(after, cmd.output);
      }),
    [],
  );

  // Shells without integration never report: settle once the program is gone.
  const leafId = run?.status === "running" ? run.leafId : null;
  useEffect(() => {
    if (leafId === null) return;
    let quiet = 0;
    const id = setInterval(async () => {
      if (isLeafCommandRunning(leafId)) return void (quiet = 0);
      quiet = (await leafHasForegroundProcess(leafId)) ? 0 : quiet + 1;
      if (quiet >= 3) useRunDock.getState().settle(leafId);
    }, 1000);
    return () => clearInterval(id);
  }, [leafId]);

  // The panel's tab disappearing (shell exited, space closed) clears its state.
  useEffect(() => {
    if (!current && run) useRunDock.getState().forget(spaceId);
  }, [current, run, spaceId]);

  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = rootRef.current?.getBoundingClientRect().height ?? height;
    const max = (rootRef.current?.parentElement?.getBoundingClientRect().height ?? 800) - 80;
    const move = (ev: PointerEvent) => useRunDock.getState().setHeight(Math.min(max, startH + (startY - ev.clientY)));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // Rerun on save: any file saved in Gear (outside build output) runs the panel's file again.
  const rerunOnSave = useRunDock((s) => s.rerunOnSave);
  const rerunRef = useRef(onRerun);
  rerunRef.current = onRerun;
  useEffect(() => {
    if (!rerunOnSave) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = listen<{ path: string }>("fs:file-written", (e) => {
      if (IGNORED_SAVES.test(e.payload.path)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const last = useRunDock.getState().runs[spaceId];
        // F5 saves before it runs: that save must not start a second run.
        if (!last || Date.now() - last.startedAt < 1000) return;
        rerunRef.current(last.file, last.repeat);
      }, 300);
    });
    return () => {
      if (timer) clearTimeout(timer);
      void stop.then((off) => off());
    };
  }, [rerunOnSave, spaceId]);

  const hasHistory = useRunDock((s) => s.history.length > 0);
  const visible = open && !!current;
  const running = run?.status === "running";

  return (
    <div
      ref={rootRef}
      role="region"
      aria-label="Run output"
      className={cn("relative flex shrink-0 flex-col border-t border-border/60 bg-background", !visible && "hidden")}
      style={maximized ? { height: "100%" } : { height, minHeight: MIN_DOCK_HEIGHT }}
    >
      {!maximized && (
        // biome-ignore lint/a11y/noStaticElementInteractions: drag handle; the size is also reachable via Maximize
        <div onPointerDown={startResize} className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize hover:bg-primary/30" />
      )}
      <div className="@container/runhdr flex h-8 shrink-0 items-center gap-2 border-b border-border/40 bg-card/50 px-3">
        {/* Everything but the buttons: the file name gives way first when narrow. */}
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
        <HugeiconsIcon icon={PlayIcon} size={12} className="shrink-0 text-emerald-500" />
        <span className="min-w-0 truncate text-[12px] font-medium">
          {run ? `${run.label} · ${basename(run.file)}` : "Run"}
        </span>
        {run?.args && (
          <span className="max-w-[30%] truncate font-mono text-[11px] text-muted-foreground" title={`Arguments: ${run.args}`}>
            {run.args}
          </span>
        )}
        <StatusChip run={run} />
        {run?.install && run.status !== "running" && (
          <Button
            variant="outline"
            size="sm"
            className="h-6 shrink-0 rounded-md px-2 text-[11px]"
            title={run.install.command}
            onClick={() => {
              submitToLeaf(run.leafId, run.install!.command);
              useRunDock.getState().setInstall(run.leafId, undefined);
            }}
          >
            Install {run.install.package}
          </Button>
        )}
        {run && run.status === "done" && run.exitCode !== null && run.exitCode !== 0 && !run.install && (
          <Button variant="ghost" size="sm" className="h-6 shrink-0 rounded-md px-1.5 text-[11px] text-muted-foreground" title="Ask AI what went wrong (sends this run's output)" onClick={() => void explainRun(run)}>
            Explain
          </Button>
        )}
        {run && run.status === "done" && run.exitCode !== null && run.exitCode !== 0 && !run.install && (
          <Button variant="ghost" size="sm" className="h-6 shrink-0 rounded-md px-1.5 text-[11px] text-primary" title="Have the AI agent fix it (sends this run's output to the AI panel)" onClick={() => void fixRun(run)} data-run-fix>
            Fix with AI
          </Button>
        )}
        {run?.missing && (
          <span className="min-w-0 truncate text-[11px] text-amber-500" title={run.missing}>
            {run.missing}
          </span>
        )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {running ? (
            <IconButton
              label="Stop (Ctrl+C)"
              icon={StopIcon}
              onClick={() => {
                if (!run) return;
                useRunDock.getState().markStopping(run.leafId);
                interruptLeaf(run.leafId);
              }}
            />
          ) : (
            <IconButton label="Run again (F5 in the editor)" icon={Refresh01Icon} disabled={!run} onClick={() => run && onRerun(run.file, run.repeat)} />
          )}
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={rerunOnSave}
            title={rerunOnSave ? "Rerunning whenever a file is saved — click to stop" : "Run again whenever a file is saved"}
            className={cn("h-6 rounded-md px-1.5 text-[11px]", rerunOnSave ? "bg-primary/15 text-primary" : "text-muted-foreground")}
            disabled={!run}
            onClick={() => useRunDock.getState().toggleRerunOnSave()}
          >
            On save
          </Button>
          {/* Secondary actions: buttons when there is room, a menu when narrow. */}
          <span className="hidden items-center gap-0.5 @xl/runhdr:flex">
            <IconButton label="Run history" icon={Clock01Icon} disabled={!hasHistory} onClick={() => void pickFromHistory(onRerun)} />
            <IconButton label="Copy output" icon={Copy01Icon} disabled={!run} onClick={() => void copyOutput(run)} />
            <IconButton label="Clear output" icon={Delete02Icon} disabled={!current} onClick={() => current && leafTerminal(current.activeLeafId)?.clear()} />
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="More" title="More" className="size-6 rounded-md text-muted-foreground @xl/runhdr:hidden" data-run-more>
                <HugeiconsIcon icon={MoreHorizontalIcon} size={13} strokeWidth={2} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-40">
              <DropdownMenuItem disabled={!hasHistory} onSelect={() => void pickFromHistory(onRerun)} className="gap-2 text-[12px]">
                <HugeiconsIcon icon={Clock01Icon} size={13} />
                Run history
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!run} onSelect={() => void copyOutput(run)} className="gap-2 text-[12px]">
                <HugeiconsIcon icon={Copy01Icon} size={13} />
                Copy output
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!current} onSelect={() => current && leafTerminal(current.activeLeafId)?.clear()} className="gap-2 text-[12px]">
                <HugeiconsIcon icon={Delete02Icon} size={13} />
                Clear output
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton
            label={maximized ? "Restore panel size" : "Maximize panel"}
            icon={maximized ? ArrowShrink02Icon : ArrowExpand01Icon}
            onClick={() => useRunDock.getState().toggleMaximized()}
          />
          <IconButton label="Hide (the program keeps running)" icon={ArrowDown01Icon} onClick={() => useRunDock.getState().hide()} />
          <IconButton
            label="Close the run terminal"
            icon={Cancel01Icon}
            className="size-6 rounded-md text-muted-foreground hover:text-red-500"
            disabled={!current}
            onClick={() => {
              if (!current) return;
              useRunDock.getState().hide();
              onKill(current.id);
            }}
          />
        </div>
      </div>
      <div className="relative min-h-0 flex-1 px-3 pb-2">
        <TerminalStack
          tabs={runTabs}
          activeId={visible && current ? current.id : -1}
          registerHandle={registerHandle}
          onSearchReady={onSearchReady}
          onCwd={onCwd}
          onExit={onExit}
          onFocusLeaf={onFocusLeaf}
        />
      </div>
    </div>
  );
}
