// The conversation with an ACP agent (Claude Code, Codex, Gemini CLI):
// replies, thoughts, tool calls with their diffs, the plan, and the
// permission questions the agent asks before it edits or runs anything.

import {
  AiMagicIcon,
  Alert02Icon,
  ArrowDataTransferHorizontalIcon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  BrainIcon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  CheckListIcon,
  Delete02Icon,
  Attachment01Icon,
  File01Icon,
  Globe02Icon,
  Loading03Icon,
  PencilEdit02Icon,
  Search01Icon,
  ShieldKeyIcon,
  TerminalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ComponentProps, memo, useEffect, useMemo, useState } from "react";
import { Conversation, ConversationContent, ConversationScrollButton } from "@/components/ai-elements/conversation";
import { useChatFinding } from "@/components/ai-elements/find-in-chat";
import { AiMessageResponse } from "../components/AiChat";
import { app } from "@/app/appBridge";
import { cn } from "@/lib/utils";
import { useChatStore } from "../store/chatStore";
import { ContinueLater } from "../components/ContinueLater";
import { AsideCard } from "../components/AsideCard";
import { ErrorCard, PanelEmptyState, UserBubble, WorkingDots } from "../components/panelParts";
import { agentDef, type AgentId, type Availability, detectAgents } from "./agents";
import { type DiffContent, type Item, subagentSteps, type ToolItem } from "./protocol";
import { openTextViewer } from "@/modules/compare/CompareDialog";
import { ViewingBanner } from "./AgentHistoryPicker";
import { splitAttachments, splitContextNote, unfence } from "./messageParts";
import { GoalStrip } from "../components/GoalStrip";
import { AGENT_GOAL } from "../lib/goal";
import { ChangesBar } from "./ChangesBar";
import { CheckpointButton } from "../components/CheckpointButton";
import { CheckStrip } from "../components/CheckStrip";
import { EditMessage, MessageActions } from "../components/MessageActions";
import { filesSince, hasChangesSince, useCheckpoints } from "../lib/checkpoints";
import { QueuedMessages } from "./QueuedMessages";
import { summarizeTurn, summaryText } from "./turnSummary";
import { runLabel, type StepRun, stepRuns } from "./stepRuns";
import { BackgroundStrip } from "./BackgroundStrip";
import { PlanStrip } from "./PlanStrip";
import { AgentCopyBar, OwnCopySwitch } from "./OwnCopy";
import { RemoteStrip } from "./RemoteStrip";
import { Questions } from "./QuestionCard";
import { useAcpStore } from "./store";

type Icon = ComponentProps<typeof HugeiconsIcon>["icon"];

const TOOL_ICON: Record<string, Icon> = {
  read: File01Icon,
  edit: PencilEdit02Icon,
  delete: Delete02Icon,
  move: ArrowDataTransferHorizontalIcon,
  search: Search01Icon,
  execute: TerminalIcon,
  think: BrainIcon,
  fetch: Globe02Icon,
  switch_mode: ArrowDataTransferHorizontalIcon,
};

function openPath(path: string, line?: number | null) {
  const root = app().workspaceRoot() ?? "";
  const abs = /^([a-zA-Z]:)?[\\/]/.test(path) ? path : `${root.replace(/[\\/]+$/, "")}/${path}`;
  app().openFile(abs, line ?? undefined);
}

/** A compact line diff: removed lines from the old text, added from the new. */
export function diffLines(oldText: string | null | undefined, newText: string): { sign: " " | "-" | "+"; text: string }[] {
  const a = oldText ? oldText.split("\n") : [];
  const b = newText.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }
  const ctx = (lines: string[]) => lines.map((text) => ({ sign: " " as const, text }));
  return [...ctx(a.slice(Math.max(0, start - 2), start)), ...a.slice(start, endA + 1).map((text) => ({ sign: "-" as const, text })), ...b.slice(start, endB + 1).map((text) => ({ sign: "+" as const, text })), ...ctx(b.slice(endB + 1, endB + 3))];
}

/** +added / −removed counts for a diff. */
export function diffStat(d: DiffContent): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of diffLines(d.oldText, d.newText)) {
    if (l.sign === "+") added++;
    else if (l.sign === "-") removed++;
  }
  return { added, removed };
}

const fileName = (p: string) => p.replace(/\\/g, "/").split("/").pop() ?? p;

/** A path inside the workspace as the project sees it ("src/a.ts"); others stay whole. */
export function projectPath(path: string, root: string | null): string {
  const p = path.replace(/\\/g, "/");
  const r = (root ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  return r && p.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? p.slice(r.length + 1) : path;
}

/**
 * The composer's context note (see ambientContext.ts) shown as a chip: "a.py"
 * or "a.py:3-5", with the message itself as the bubble.
 */

function DiffStat({ d }: { d: DiffContent }) {
  const { added, removed } = diffStat(d);
  return (
    <span className="shrink-0 font-mono text-[10.5px]">
      <span className="text-emerald-500">+{added}</span> <span className="text-red-500">−{removed}</span>
    </span>
  );
}

function DiffView({ d }: { d: DiffContent }) {
  const lines = diffLines(d.oldText, d.newText);
  const shown = lines.slice(0, 120);
  return (
    <div className="overflow-hidden rounded-lg border border-border/60 bg-background/60">
      <button type="button" className="flex w-full items-center gap-2 border-b border-border/50 bg-muted/40 px-2.5 py-1 text-left hover:bg-muted/70" onClick={() => openPath(d.path)} title={`Open ${d.path}`}>
        <HugeiconsIcon icon={File01Icon} size={12} className="shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
          {d.oldText == null && <span className="mr-1 rounded bg-emerald-500/15 px-1 text-[10px] text-emerald-500">new</span>}
          {projectPath(d.path, app().workspaceRoot())}
        </span>
        <DiffStat d={d} />
      </button>
      <pre className="max-h-72 overflow-auto py-1 font-mono text-[11px] leading-[1.55]">
        {shown.map((l, i) => (
          <div key={i} className={cn("flex px-2.5", l.sign === "+" && "bg-emerald-500/10", l.sign === "-" && "bg-red-500/10")}>
            <span className={cn("w-4 shrink-0 select-none", l.sign === "+" ? "text-emerald-500" : l.sign === "-" ? "text-red-500" : "text-muted-foreground/50")}>{l.sign === " " ? "" : l.sign}</span>
            <span className={cn("whitespace-pre", l.sign === " " && "text-muted-foreground")}>{l.text}</span>
          </div>
        ))}
        {lines.length > shown.length && <div className="px-2.5 pt-1 text-muted-foreground">… {lines.length - shown.length} more lines</div>}
      </pre>
    </div>
  );
}

/** `printing`: it is already writing output, so it runs rather than waits. */
function StatusPill({ status, printing }: { status: ToolItem["status"]; printing?: boolean }) {
  if (status === "in_progress" || status === "pending")
    return (
      <span className="flex shrink-0 items-center gap-1 text-[10.5px] text-sky-500">
        <HugeiconsIcon icon={Loading03Icon} size={11} className="animate-spin" />
        {status === "pending" && !printing ? "waiting" : "running"}
      </span>
    );
  if (status === "failed") return <HugeiconsIcon icon={CancelCircleIcon} size={13} className="shrink-0 text-red-500" aria-label="failed" />;
  return <HugeiconsIcon icon={CheckmarkCircle02Icon} size={13} className="shrink-0 text-emerald-500" aria-label="done" />;
}

/** The newest lines of a command that is still running. */
const TAIL_LINES = 8;

function LiveTail({ text }: { text: string }) {
  const lines = text.replace(/\s+$/, "").split(/\r?\n/);
  const shown = lines.slice(-TAIL_LINES);
  return (
    <pre className="border-t border-border/40 px-2.5 py-1.5 font-mono text-[10.5px] leading-[1.5] text-muted-foreground" data-acp-live>
      {lines.length > shown.length && <div className="opacity-60">… {lines.length - shown.length} lines above</div>}
      {shown.join("\n")}
    </pre>
  );
}

/** A picture a tool returned; click for full size. */
function Picture({ src }: { src: string }) {
  const [big, setBig] = useState(false);
  return (
    <button type="button" className={cn("block overflow-hidden rounded-lg border border-border/60", big ? "cursor-zoom-out" : "cursor-zoom-in")} onClick={() => setBig(!big)} title={big ? "Smaller" : "Full size"}>
      <img src={src} alt="" className={cn("block", big ? "w-full" : "max-h-48 max-w-full object-contain")} data-acp-picture />
    </button>
  );
}

/** Shown in the card; longer output opens whole in the text viewer. */
const OUTPUT_SHOWN = 8000;

function ToolOutput({ title, text }: { title: string; text: string }) {
  const cut = text.length > OUTPUT_SHOWN;
  return (
    <div>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/50 px-2.5 py-2 font-mono text-[11px] leading-[1.5]">{cut ? text.slice(0, OUTPUT_SHOWN) : text}</pre>
      {cut && (
        <button type="button" className="mt-1 text-[10.5px] text-primary hover:underline" onClick={() => openTextViewer(title, text)} data-acp-full-output>
          … {(text.length - OUTPUT_SHOWN).toLocaleString()} more characters: show all {text.split("\n").length.toLocaleString()} lines
        </button>
      )}
    </div>
  );
}

/** The steps of each subagent, by its Task step (see subagentSteps). */
type Steps = Map<string, ToolItem[]>;

/** A step the agent took. A Task step holds the steps of the subagent it started. */
function ToolView({ t, steps }: { t: ToolItem; steps: Steps }) {
  const pictures = t.images ?? [];
  const running = t.status === "pending" || t.status === "in_progress";
  const own = steps.get(t.id) ?? [];
  const latest = own[own.length - 1];
  const hasBody = t.diffs.length > 0 || !!t.text || t.locations.length > 0 || pictures.length > 0 || own.length > 0 || !!t.report;
  const [opened, setOpen] = useState(t.diffs.length > 0);
  // A subagent's steps can be searched for, as before they went inside.
  const open = (useChatFinding((s) => s.on) && own.length > 0) || opened;
  const first = t.diffs[0];
  return (
    <div className={cn("overflow-hidden rounded-xl border bg-card/60", t.status === "failed" ? "border-red-500/40" : "border-border/60")} data-acp-tool={t.toolKind} data-acp-subagent={own.length ? own.length : undefined}>
      <button type="button" className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-muted/40" onClick={() => hasBody && setOpen(!open)} aria-expanded={hasBody ? open : undefined}>
        <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <HugeiconsIcon icon={TOOL_ICON[t.toolKind] ?? AiMagicIcon} size={12} />
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{t.title}</span>
        {own.length > 0 && <span className="shrink-0 text-[10.5px] text-muted-foreground">{own.length === 1 ? "1 step" : `${own.length} steps`}</span>}
        {!open && pictures[0] && <img src={`data:${pictures[0].mimeType};base64,${pictures[0].data}`} alt="" className="h-5 max-w-12 shrink-0 rounded border border-border/60 object-cover" data-acp-thumb />}
        {first && <DiffStat d={first} />}
        {t.exitCode != null && t.exitCode !== 0 && <span className="shrink-0 font-mono text-[10px] text-red-500">exit {t.exitCode}</span>}
        <StatusPill status={t.status} printing={!!t.text || own.length > 0} />
        {hasBody && <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={12} className="shrink-0 text-muted-foreground" />}
      </button>
      {!open && running && t.text && <LiveTail text={t.text} />}
      {/* What the subagent is doing now. */}
      {!open && running && latest && (
        <div className="flex items-center gap-1.5 border-t border-border/40 px-2.5 py-1 text-[11px] text-muted-foreground" data-acp-subagent-now>
          <HugeiconsIcon icon={TOOL_ICON[latest.toolKind] ?? AiMagicIcon} size={11} className="shrink-0" />
          <span className="min-w-0 truncate">{latest.title}</span>
        </div>
      )}
      {open && hasBody && (
        <div className="space-y-1.5 border-t border-border/40 px-2.5 py-2">
          {t.locations.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {t.locations.slice(0, 6).map((l, i) => (
                <button key={i} type="button" className="rounded-md bg-muted/60 px-1.5 py-0.5 font-mono text-[10.5px] text-primary hover:bg-muted" onClick={() => openPath(l.path, l.line)} title={l.path}>
                  {fileName(l.path)}
                  {l.line ? `:${l.line}` : ""}
                </button>
              ))}
            </div>
          )}
          {own.length > 0 && (
            <div className="space-y-1 border-l-2 border-border/60 pl-2" data-acp-subagent-steps>
              {own.map((x) => (
                <ToolView key={x.id} t={x} steps={steps} />
              ))}
            </div>
          )}
          {t.diffs.map((d, i) => (
            <DiffView key={i} d={d} />
          ))}
          {pictures.map((p, i) => (
            <Picture key={i} src={`data:${p.mimeType};base64,${p.data}`} />
          ))}
          {t.report ? (
            <div className="rounded-lg bg-muted/50 px-2.5 py-2 text-[12px] leading-relaxed [&_pre]:text-[11px]" data-acp-subagent-report>
              <AiMessageResponse>{t.report}</AiMessageResponse>
            </div>
          ) : (
            t.text && <ToolOutput title={t.title} text={unfence(t.text)} />
          )}
        </div>
      )}
    </div>
  );
}

function ThoughtView({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-[11.5px]">
      <button type="button" onClick={() => setOpen(!open)} className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground" aria-expanded={open}>
        <HugeiconsIcon icon={BrainIcon} size={12} />
        <span>Thinking</span>
        <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={11} />
      </button>
      {open && <div className="mt-1 whitespace-pre-wrap border-l-2 border-border pl-2.5 leading-relaxed text-muted-foreground">{text}</div>}
    </div>
  );
}

function PlanView({ entries }: { entries: Extract<Item, { kind: "plan" }>["entries"] }) {
  const done = entries.filter((e) => e.status === "completed").length;
  return (
    <div className="rounded-xl border border-border/60 bg-card/60 px-3 py-2" data-acp-plan>
      <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-medium">
        <HugeiconsIcon icon={CheckListIcon} size={13} className="text-muted-foreground" />
        <span>Plan</span>
        <span className="ml-auto font-normal text-muted-foreground">
          {done}/{entries.length}
        </span>
      </div>
      <div className="mb-2 h-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${entries.length ? (done / entries.length) * 100 : 0}%` }} />
      </div>
      <div className="space-y-1">
        {entries.map((e, i) => (
          <div key={i} className={cn("flex items-start gap-2 text-[12px]", e.status === "completed" && "text-muted-foreground line-through")}>
            <span className={cn("mt-1 size-2 shrink-0 rounded-full border", e.status === "completed" ? "border-emerald-500 bg-emerald-500" : e.status === "in_progress" ? "border-sky-500 bg-sky-500/40" : "border-muted-foreground/50")} />
            <span>{e.content}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A message the user sent; "Edit and resend" forks the agent's conversation from just before it. */
function UserItem({ item, index }: { item: Extract<Item, { kind: "user" }>; index: number }) {
  const [editing, setEditing] = useState(false);
  const [restore, setRestore] = useState(true);
  useCheckpoints((s) => s.version);
  // The first message has nothing before it to keep; any other needs the agent's cursor.
  const canFork = useAcpStore((s) => !s.viewing && s.status !== "working" && s.status !== "starting" && (!!item.cursor || !s.items.slice(0, index).some((x) => x.kind === "user")));
  const { attachments, rest: typed } = splitAttachments(item.text);
  const { context, rest } = splitContextNote(typed);
  const chip = "inline-flex items-center gap-1 rounded-md border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[10.5px] text-muted-foreground";
  const chips =
    context || attachments.length ? (
      <div className="flex flex-wrap justify-end gap-1">
        {context && (
          <span className={chip} title="Sent along as context">
            <HugeiconsIcon icon={File01Icon} size={11} />
            {context}
          </span>
        )}
        {attachments.map((a, i) => (
          <button key={i} type="button" className={cn(chip, "hover:bg-muted hover:text-foreground")} title="Attached: click to view" onClick={() => openTextViewer(a.name, a.text)}>
            <HugeiconsIcon icon={Attachment01Icon} size={11} />
            {a.name}
          </button>
        ))}
      </div>
    ) : null;
  if (editing) {
    const files = item.checkpoint !== undefined && hasChangesSince(item.checkpoint) ? filesSince(item.checkpoint).length : 0;
    return (
      <EditMessage
        initial={rest}
        onCancel={() => setEditing(false)}
        footer={
          files > 0 ? (
            <label className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground" data-acp-edit-restore>
              <input type="checkbox" checked={restore} onChange={(e) => setRestore(e.target.checked)} className="size-3 accent-primary" />
              Also put back the {files === 1 ? "file" : `${files} files`} changed since (Rewind keeps the current versions)
            </label>
          ) : null
        }
        onSave={(next) => {
          setEditing(false);
          // Attachments and context around the typed words stay.
          const at = item.text.lastIndexOf(rest);
          const full = at < 0 ? next : item.text.slice(0, at) + next + item.text.slice(at + rest.length);
          void useAcpStore
            .getState()
            .resendFrom(index, full, files > 0 && restore)
            .then((ok) => {
              if (!ok) useChatStore.getState().focusInput(next);
            });
        }}
      />
    );
  }
  return (
    <div className="group/msg flex flex-col items-end gap-0.5 self-end" data-acp-user>
      {rest ? <UserBubble chips={chips}>{rest}</UserBubble> : <div className="ml-10 flex justify-end">{chips}</div>}
      {item.remote && (
        <span className="text-[10.5px] text-muted-foreground" data-acp-remote-message>
          From your phone or claude.ai
        </span>
      )}
      <div className="flex items-center gap-1">
        <CheckpointButton checkpoint={item.checkpoint} />
        <MessageActions id={`u-${item.checkpoint ?? item.text.length}`} text={rest} editLabel={canFork ? "Edit and resend" : "Write this again"} onEdit={rest ? () => (canFork ? setEditing(true) : useChatStore.getState().focusInput(rest)) : undefined} />
      </div>
    </div>
  );
}

/** Finished steps in a row, folded into one line; open, they show as usual. */
function StepRunView({ run, items, steps }: { run: StepRun; items: Item[]; steps: Steps }) {
  const [opened, setOpen] = useState(false);
  const open = useChatFinding((s) => s.on) || opened;
  const failed = run.steps.filter((x) => x.status === "failed").length;
  return (
    <div data-acp-run={run.steps.length}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-1.5 rounded-lg px-1 py-0.5 text-left text-[11.5px] text-muted-foreground hover:bg-muted/40 hover:text-foreground">
        <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={11} className="shrink-0" />
        <span className="min-w-0 truncate">{runLabel(run.steps)}</span>
        {failed > 0 && <span className="shrink-0 text-red-500">· {failed} failed</span>}
      </button>
      {open && (
        <div className="mt-1.5 space-y-1.5 border-l-2 border-border/60 pl-2" data-acp-run-steps>
          {items.slice(run.start, run.end + 1).map((x, k) =>
            x.kind === "tool" && x.parent && steps.has(x.parent) ? null : <ItemView key={run.start + k} item={x} index={run.start + k} steps={steps} />,
          )}
        </div>
      )}
    </div>
  );
}

function ItemView({ item, index, steps }: { item: Item; index: number; steps: Steps }) {
  switch (item.kind) {
    case "user":
      return <UserItem item={item} index={index} />;
    case "agent":
      return (
        <div className="text-[13px] leading-relaxed [&_pre]:text-[11.5px]" data-acp-agent>
          <AiMessageResponse>{item.text}</AiMessageResponse>
        </div>
      );
    case "thought":
      return <ThoughtView text={item.text} />;
    case "tool":
      return <ToolView t={item} steps={steps} />;
    case "plan":
      return <PlanView entries={item.entries} />;
    case "status":
      return (
        <div className="rounded-xl border border-border/60 bg-card/60 px-3 py-2 text-[12px]" data-acp-status>
          <div className="mb-1 text-[11.5px] font-medium">Status</div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            {item.rows.map((r) => (
              <div key={r.label} className="contents">
                <dt className="text-muted-foreground">{r.label}</dt>
                <dd className="min-w-0 break-words">{r.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      );
    case "notice":
      return (
        <div className={cn("flex items-start gap-1.5 text-[11.5px]", item.tone === "error" ? "text-red-500" : "text-muted-foreground")}>
          {item.tone === "error" && <HugeiconsIcon icon={Alert02Icon} size={12} className="mt-0.5 shrink-0" />}
          <span>{item.text}</span>
        </div>
      );
  }
}

function Permissions() {
  const permissions = useAcpStore((s) => s.permissions);
  const answer = useAcpStore((s) => s.answer);
  if (!permissions.length) return null;
  const p = permissions[0];
  const t = p.request.toolCall;
  const diffs = (t.content ?? []).filter((c): c is DiffContent => c.type === "diff");
  // What the agent says about it: the plan to approve, or what a command is for.
  const said = (t.content ?? [])
    .flatMap((c) => (c.type === "content" && c.content.type === "text" && typeof c.content.text === "string" ? [c.content.text] : []))
    .join("\n\n")
    .trim();
  const plan = t.kind === "switch_mode" && said.length > 0;
  const command = t.kind === "execute" && !!t.title;
  return (
    <div className="mx-2 mb-2 overflow-hidden rounded-xl border border-amber-500/40 bg-amber-500/[0.07] shadow-sm" data-acp-permission>
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <HugeiconsIcon icon={ShieldKeyIcon} size={14} className="shrink-0 text-amber-500" />
        <span className="text-[12px] font-semibold">{plan ? "Start on this plan?" : "Allow this?"}</span>
        {permissions.length > 1 && <span className="ml-auto text-[10.5px] text-muted-foreground">+{permissions.length - 1} waiting</span>}
      </div>
      {plan ? (
        <div className="mx-2.5 mb-2 mt-1.5 max-h-80 overflow-y-auto rounded-lg border border-border/50 bg-background/60 px-3 py-2 text-[12.5px] leading-relaxed [&_h1]:mb-1 [&_h1]:mt-2 [&_h1]:text-[14px] [&_h2]:mb-1 [&_h2]:mt-2 [&_h2]:text-[13px] [&_h3]:text-[12.5px]" data-acp-plan-text>
          <AiMessageResponse>{said}</AiMessageResponse>
        </div>
      ) : (
        <div className="px-3 pb-2 pt-1 text-[12px] text-foreground/90">
          {command ? <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-background/60 px-2 py-1 font-mono text-[11px]">{t.title}</pre> : (t.title ?? "The agent wants to use a tool.")}
          {said && <div className="mt-1 text-[11.5px] text-muted-foreground" data-acp-permission-note>{said}</div>}
        </div>
      )}
      {diffs.length > 0 && (
        <div className="space-y-1.5 px-2.5 pb-2">
          {diffs.map((d, i) => (
            <DiffView key={i} d={d} />
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5 border-t border-amber-500/20 bg-background/40 px-2.5 py-2">
        {p.request.options.map((o) => {
          const allow = o.kind.startsWith("allow");
          return (
            <button
              key={o.optionId}
              type="button"
              data-acp-option={o.kind}
              onClick={() => answer(p.id, { outcome: "selected", optionId: o.optionId })}
              className={cn(
                "rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                allow && o.kind === "allow_once" ? "bg-primary text-primary-foreground hover:bg-primary/90" : allow ? "border border-emerald-600/40 bg-emerald-600/10 hover:bg-emerald-600/20" : "border border-border/70 hover:bg-muted",
              )}
            >
              {o.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Setup({ agent, avail }: { agent: AgentId; avail: Availability | null }) {
  const def = agentDef(agent);
  const a = avail?.[agent];
  const status = useAcpStore((s) => s.status);
  const authMethods = useAcpStore((s) => s.authMethods);
  const signIn = useAcpStore((s) => s.signIn);
  const runInTerminal = (cmd: string) => app().openTerminal({ command: cmd });
  const card = "m-3 space-y-2 rounded-xl border border-border/60 bg-card/60 p-3 text-[12px]";
  if (status === "signin")
    return (
      <div className={card} data-acp-signin>
        <div className="text-[12.5px] font-semibold">Sign in to {def.name}</div>
        <div className="text-muted-foreground">{def.name} runs on your {def.plan} account. Sign in once, then send your message again.</div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className="rounded-lg bg-primary px-2.5 py-1 font-medium text-primary-foreground hover:bg-primary/90" onClick={() => runInTerminal(def.signIn)}>
            Sign in (runs <span className="font-mono">{def.signIn}</span>)
          </button>
          {authMethods.map((m) => (
            <button key={m.id} type="button" className="rounded-lg border border-border/70 px-2.5 py-1 hover:bg-muted" title={m.description ?? undefined} onClick={() => void signIn(m.id)}>
              {m.name}
            </button>
          ))}
        </div>
      </div>
    );
  if (a && (!a.installed || !a.launcher))
    return (
      <div className={card} data-acp-install>
        <div className="text-[12.5px] font-semibold">{def.name} is not installed</div>
        <div className="text-muted-foreground">{!a.launcher ? "Node.js (npx) is needed to start it. " : ""}Install it and sign in with your {def.plan} account:</div>
        <button type="button" className="rounded-lg bg-primary px-2.5 py-1 font-mono font-medium text-primary-foreground hover:bg-primary/90" onClick={() => runInTerminal(`${def.install}; ${def.signIn}`)}>
          {def.install}
        </button>
      </div>
    );
  return null;
}

/** Everything the agent said in the turn that ends at `end`. */
export function replyBefore(items: readonly Item[], end: number): string {
  const said: string[] = [];
  for (let i = end; i >= 0 && items[i].kind !== "user"; i--) {
    const it = items[i];
    if (it.kind === "agent") said.unshift(it.text);
  }
  return said.join("\n\n").trim();
}

function EmptyState({ agent }: { agent: AgentId }) {
  const def = agentDef(agent);
  const focusInput = useChatStore((s) => s.focusInput);
  const copy = useAcpStore((s) => !!s.copy);
  const where = copy ? "in its own copy of this folder (a git worktree)" : "in this folder";
  return <PanelEmptyState title={`Ask ${def.name}`} subtitle={`Works ${where} on your ${def.plan} account, and asks before it edits files or runs commands.`} onPick={(t) => focusInput(t)} footer={<OwnCopySwitch />} />;
}

/** The AI panel's body while an ACP agent is the engine. */
/**
 * One message of the user's and what the agent did about it (items start to
 * end). Drawn again only when one of its items changes, so a reply streaming
 * in at the end of a long chat redraws only its own turn.
 */
const TurnView = memo(
  function TurnView({ items, start, end, live, last }: { items: Item[]; start: number; end: number; /** The agent is still on it. */ live: boolean; /** Nothing comes after it. */ last: boolean }) {
    const turn = items.slice(start, end + 1);
    const steps = subagentSteps(turn);
    const isStep = (x: Item) => x.kind === "tool" && !!x.parent && steps.has(x.parent);
    // Where each folded run starts, and the items inside one after its start.
    const runs = stepRuns(turn, isStep, (x) => steps.has(x.id)).map((r) => ({ ...r, start: r.start + start, end: r.end + start }));
    const runAt = new Map(runs.map((r) => [r.start, r]));
    const folded = new Set(runs.flatMap((r) => Array.from({ length: r.end - r.start }, (_, k) => r.start + k + 1)));
    return (
      <>
        {turn.map((it, k) => {
          const i = start + k;
          // Under the last thing said in the turn, once it is over.
          const ends = it.kind !== "user" && i === end && !live;
          const said = ends ? replyBefore(items, i) : "";
          const summary = ends ? summarizeTurn(items, i) : null;
          return (
            <div key={i} className="group/msg contents">
              {/* A subagent's step shows inside its Task step. */}
              {runAt.has(i) ? <StepRunView run={runAt.get(i) as StepRun} items={items} steps={steps} /> : !isStep(it) && !folded.has(i) && <ItemView item={it} index={i} steps={steps} />}
              {summary && (
                <div className="-mt-1.5 text-[10.5px] text-muted-foreground" data-acp-turn-summary>
                  {summaryText(summary)}
                </div>
              )}
              {said && (
                <div className="group/msg -mt-2">
                  <MessageActions id={`acp-${i}`} text={said} speak pinned={last} />
                </div>
              )}
            </div>
          );
        })}
      </>
    );
  },
  (a, b) => {
    if (a.start !== b.start || a.end !== b.end || a.live !== b.live || a.last !== b.last) return false;
    for (let i = a.start; i <= a.end; i++) if (a.items[i] !== b.items[i]) return false;
    return true;
  },
);

/** Where each turn starts and ends: a new one at each message of the user's. */
export function turnsOf(items: readonly Item[]): [number, number][] {
  const turns: [number, number][] = [];
  items.forEach((x, i) => {
    if (i === 0 || x.kind === "user") turns.push([i, i]);
    else turns[turns.length - 1][1] = i;
  });
  return turns;
}

export function AcpConversation({ agent }: { agent: AgentId }) {
  const items = useAcpStore((s) => s.items);
  const turns = useMemo(() => turnsOf(items), [items]);
  const status = useAcpStore((s) => s.status);
  const error = useAcpStore((s) => s.error);
  const autonomous = useAcpStore((s) => s.autonomous);
  const reset = useAcpStore((s) => s.reset);
  const [avail, setAvail] = useState<Availability | null>(null);
  useEffect(() => {
    void detectAgents().then(setAvail);
  }, []);
  // An empty chat on screen, or an earlier one: the agent starts now, so the next message doesn't wait for it.
  const empty = items.length === 0;
  const viewing = useAcpStore((s) => s.viewing);
  const shownId = useAcpStore((s) => s.shownId());
  const ready = !!avail?.[agent]?.installed && !!avail?.[agent]?.launcher;
  useEffect(() => {
    if (!ready || !(empty || viewing)) return;
    // Looking through earlier chats one after another: only the one stayed on.
    const t = setTimeout(() => useAcpStore.getState().warmUp(), viewing ? 1500 : 0);
    return () => clearTimeout(t);
  }, [empty, viewing, ready, agent]);
  const def = agentDef(agent);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-acp-conversation={agent}>
      <ViewingBanner />
      <Setup agent={agent} avail={avail} />
      {items.length === 0 && status !== "signin" && status !== "starting" && status !== "working" ? (
        <EmptyState agent={agent} />
      ) : (
        <Conversation>
          <ConversationContent className="gap-3.5 px-3.5 py-3">
            {turns.map(([start, end]) => (
              <TurnView key={start} items={items} start={start} end={end} live={end === items.length - 1 && (status === "working" || status === "starting")} last={end === items.length - 1} />
            ))}
            {(status === "starting" || status === "working") && <WorkingDots label={status === "starting" ? `Starting ${def.name}…` : autonomous ? `${def.name} is working on its own…` : `${def.name} is working…`} stoppable={status === "working"} />}
            {error && <ErrorCard message={error} actionLabel="Start over" onAction={() => void reset()}><ContinueLater message={error} chat={null} /></ErrorCard>}
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>
      )}
      <AgentCopyBar />
      <RemoteStrip />
      <BackgroundStrip />
      <PlanStrip />
      <QueuedMessages />
      {shownId && <AsideCard sessionId={shownId} />}
      <CheckStrip />
      <ChangesBar />
      <GoalStrip id={AGENT_GOAL} />
      <Questions />
      <Permissions />
    </div>
  );
}
