import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Cancel01Icon,
  Edit02Icon,
  FileEditIcon,
  FilePlusIcon,
  FolderAddIcon,
  Globe02Icon,
  Plug01Icon,
  TerminalIcon,
  Tick02Icon,
  ToolsIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ToolUIPart } from "ai";
import { memo } from "react";
import { browserHost, isEditTool, ruleFor, usePermissions } from "../lib/permissions";
import { neverRule } from "../lib/denyRules";
import { originRoot, sessionRoot } from "../lib/sessionPlace";
import { useChatStore } from "../store/chatStore";

type Props = {
  part: Extract<ToolUIPart, { state: "approval-requested" }>;
  toolName: string;
  onRespond: (approved: boolean) => void;
  /** The helper agent that asks, when it isn't the chat's own. */
  by?: string;
};

const TOOL_META: Record<string, { label: string; icon: typeof FilePlusIcon }> =
  {
    write_file: { label: "Write file", icon: FilePlusIcon },
    edit: { label: "Edit file", icon: FileEditIcon },
    multi_edit: { label: "Edit file (batch)", icon: Edit02Icon },
    create_directory: { label: "Create directory", icon: FolderAddIcon },
    move_path: { label: "Move or rename", icon: FileEditIcon },
    copy_path: { label: "Copy", icon: FilePlusIcon },
    generate_image: { label: "Draw a picture (costs money)", icon: FilePlusIcon },
    delete_path: { label: "Delete, with everything in it", icon: Cancel01Icon },
    edit_notebook: { label: "Edit a notebook cell", icon: FileEditIcon },
    terminal_open: { label: "Open a terminal", icon: TerminalIcon },
    terminal_send: { label: "Type in the terminal", icon: TerminalIcon },
    rename_symbol: { label: "Rename in every file", icon: Edit02Icon },
    bash_run: { label: "Run shell command", icon: TerminalIcon },
    bash_background: { label: "Spawn background process", icon: TerminalIcon },
    web_fetch: { label: "Read a web page", icon: Globe02Icon },
    browser_open: { label: "Open a site in the browser pane", icon: Globe02Icon },
    browser_read: { label: "Read the open page", icon: Globe02Icon },
    browser_act: { label: "Act on the open page", icon: Globe02Icon },
    browser_screenshot: { label: "Take a picture of the open page", icon: Globe02Icon },
    browser_console: { label: "Read the open page's errors", icon: Globe02Icon },
    remember: { label: "Remember this for future chats", icon: ToolsIcon },
  };

/** The "don't ask again" choice for a call, when there is a safe one. */
function alwaysAllow(tool: string, input: Record<string, unknown>): { label: string; title: string; apply: () => void } | null {
  if (isEditTool(tool)) {
    if (usePermissions.getState().mode !== "ask") return null;
    return { label: "Accept all edits", title: "Edit files in this project without asking from now on (switch back in the mode menu)", apply: () => usePermissions.getState().setMode("edits") };
  }
  const rule = ruleFor(tool, input, originRoot(useChatStore.getState().activeSessionId));
  if (!rule) return null;
  return {
    label: rule.prefix ? `Always allow ${rule.prefix}` : "Always allow this tool",
    title: "In this project. Remove it any time from the mode menu.",
    apply: () => usePermissions.getState().addRule(rule),
  };
}

function AiToolApprovalImpl({ part, toolName, onRespond, by }: Props) {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(toolName);
  const meta = TOOL_META[toolName] ?? (mcp ? { label: `${mcp[1]} · ${mcp[2]}`, icon: Plug01Icon } : undefined);
  const label = meta?.label ?? toolName;
  const Icon = meta?.icon ?? ToolsIcon;
  const input = part.input as Record<string, unknown>;
  const always = alwaysAllow(toolName, input);
  const root = originRoot(useChatStore.getState().activeSessionId);
  const never = neverRule(toolName, input, sessionRoot(useChatStore.getState().activeSessionId));

  return (
    <div className="overflow-hidden rounded-xl border border-amber-500/40 bg-amber-500/[0.07] shadow-sm" data-ai-approval>
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <HugeiconsIcon
          icon={Icon}
          size={14}
          strokeWidth={1.75}
          className="shrink-0 text-amber-500"
        />
        <span className="text-[12px] font-semibold text-foreground">
          Allow this? <span className="font-normal text-foreground/80">{label}</span>
          {by && <span className="font-normal text-muted-foreground"> · {by}</span>}
        </span>
      </div>

      <div className="px-3 pb-2.5 pt-1.5">
        <PreviewBlock toolName={toolName} input={input} />
      </div>

      <div className="flex items-center justify-end gap-1.5 border-t border-amber-500/20 bg-background/40 px-2.5 py-2">
        {never && root && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              usePermissions.getState().addNever({ rule: never, root });
              onRespond(false);
            }}
            className="mr-auto h-7 min-w-0 shrink rounded-lg text-[11px] text-muted-foreground"
            title={`Refuse, now and always in this project: ${never}. Remove it any time from the mode menu.`}
            data-ai-never
          >
            <span className="truncate">Never</span>
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onRespond(false)}
          className="h-7 gap-1.5 rounded-lg text-[11px]"
        >
          <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2} />
          Deny
        </Button>
        {always && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              always.apply();
              onRespond(true);
            }}
            className="h-7 min-w-0 shrink rounded-lg text-[11px]"
            title={always.title}
            data-ai-always
          >
            <span className="truncate">{always.label}</span>
          </Button>
        )}
        <Button
          size="sm"
          variant="default"
          onClick={() => onRespond(true)}
          className="h-7 gap-1.5 rounded-lg text-[11px]"
          data-ai-approve
        >
          <HugeiconsIcon icon={Tick02Icon} size={12} strokeWidth={2} />
          Approve
        </Button>
      </div>
    </div>
  );
}

export const AiToolApproval = memo(AiToolApprovalImpl, (a, b) => {
  // The approval card never changes content for a given approvalId — once
  // the model has emitted the approval-requested part with its input, we
  // don't want to re-render on every downstream token.
  return (
    a.toolName === b.toolName &&
    a.part.approval.id === b.part.approval.id &&
    a.onRespond === b.onRespond
  );
});

function PreviewBlock({
  toolName,
  input,
}: {
  toolName: string;
  input: Record<string, unknown>;
}) {
  if (toolName === "terminal_send") {
    const keys = Array.isArray(input.keys) ? input.keys.join(" ") : null;
    return (
      <div className="space-y-1">
        {input.id === undefined && <div className="text-[10.5px] text-amber-600 dark:text-amber-400">In your own terminal, the one in front</div>}
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed">{[input.text, keys && `[${keys}]`].filter(Boolean).join(" ")}</pre>
      </div>
    );
  }
  if (toolName === "generate_image") {
    return (
      <div className="space-y-1 text-[11.5px]">
        <div className="max-h-32 overflow-y-auto whitespace-pre-wrap">{String(input.prompt ?? "")}</div>
        <div className="break-all font-mono text-[11px] text-muted-foreground">→ {String(input.path ?? "")}</div>
      </div>
    );
  }
  if (toolName === "move_path" || toolName === "copy_path") {
    return (
      <div className="space-y-0.5 break-all font-mono text-[11px]">
        <div className="text-muted-foreground">{String(input.from ?? "")}</div>
        <div>→ {String(input.to ?? "")}</div>
      </div>
    );
  }
  if (toolName === "edit_notebook") {
    return (
      <div className="space-y-1 font-mono text-[11px]">
        <div className="text-muted-foreground">
          {String(input.path ?? "")} · {String(input.action ?? "")} cell {String(input.index ?? "")}
        </div>
        {typeof input.source === "string" && <pre className="max-h-40 overflow-auto rounded-md bg-muted/60 p-2 leading-relaxed">{input.source}</pre>}
      </div>
    );
  }
  if (toolName === "bash_run" || toolName === "bash_background" || toolName === "terminal_open") {
    const cwd = typeof input.cwd === "string" ? input.cwd : null;
    return (
      <div className="space-y-1.5">
        {cwd && (
          <div className="font-mono text-[10.5px] text-muted-foreground">
            {cwd}
          </div>
        )}
        <pre
          className={cn(
            "max-h-40 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed",
          )}
        >
          {String(input.command ?? "")}
          {input.outside_sandbox === true && <span className="mt-1 block font-sans text-amber-600 dark:text-amber-400">Runs outside the sandbox: it can change files anywhere.</span>}
        </pre>
      </div>
    );
  }
  // For file mutations we deliberately do NOT preview content here —
  // streamed write/edit content thrashes the UI and the AI diff tab is the
  // authoritative place to review the change. Show just the path + a
  // one-line size hint so the user knows what's being touched.
  if (toolName === "write_file") {
    const content = typeof input.content === "string" ? input.content : "";
    const lines = content ? content.split("\n").length : 0;
    return (
      <div className="space-y-0.5 font-mono text-[11px]">
        <div className="text-muted-foreground">{String(input.path ?? "")}</div>
        <div className="text-[10.5px] text-muted-foreground/80">
          {lines} line{lines === 1 ? "" : "s"} · review in the diff tab
        </div>
      </div>
    );
  }
  if (toolName === "edit") {
    const oldStr = typeof input.old_string === "string" ? input.old_string : "";
    const newStr = typeof input.new_string === "string" ? input.new_string : "";
    const removed = oldStr ? oldStr.split("\n").length : 0;
    const added = newStr ? newStr.split("\n").length : 0;
    return (
      <div className="space-y-0.5 font-mono text-[11px]">
        <div className="text-muted-foreground">
          {String(input.path ?? "")}
          {input.replace_all ? " · replace all" : ""}
        </div>
        <div className="text-[10.5px] text-muted-foreground/80">
          −{removed} / +{added} line{added === 1 && removed === 1 ? "" : "s"} ·
          review in the diff tab
        </div>
      </div>
    );
  }
  if (toolName === "multi_edit") {
    const edits = Array.isArray(input.edits)
      ? (input.edits as Array<{ old_string?: string; new_string?: string }>)
      : [];
    return (
      <div className="space-y-0.5 font-mono text-[11px]">
        <div className="text-muted-foreground">{String(input.path ?? "")}</div>
        <div className="text-[10.5px] text-muted-foreground/80">
          {edits.length} edit{edits.length === 1 ? "" : "s"} · review in the
          diff tab
        </div>
      </div>
    );
  }
  if (toolName === "rename_symbol") {
    return (
      <div className="space-y-0.5 font-mono text-[11px]">
        <div>
          {String(input.symbol ?? "")} → {String(input.new_name ?? "")}
        </div>
        <div className="text-muted-foreground">{String(input.path ?? "")}</div>
      </div>
    );
  }
  if (toolName === "remember") {
    return (
      <div className="space-y-0.5 text-[11.5px]">
        <div>{String(input.note ?? "")}</div>
        <div className="text-[10.5px] text-muted-foreground/80">{input.scope === "notes" ? "Kept with the AI's own notes on this project" : input.scope === "project" ? "Saved in this project's AGENTS.md" : "Saved for every project, in ~/.gear/AGENTS.md"}</div>
      </div>
    );
  }
  if (toolName.startsWith("browser_")) {
    const does = [input.action, input.text ?? (input.ref !== undefined ? `element ${input.ref}` : null), input.value].filter(Boolean).join(" · ");
    return (
      <div className="space-y-0.5 text-[11px]">
        <div className="break-all font-mono text-muted-foreground">{String(input.url || browserHost(input) || "")}</div>
        {does && <div className="break-words">{does}</div>}
        <div className="text-[10.5px] text-muted-foreground/80">You may be signed in on this site; Gear sees and does what you could.</div>
      </div>
    );
  }
  if (toolName === "web_fetch") {
    let host = "";
    try {
      host = new URL(String(input.url ?? "")).host;
    } catch {
      /* shown as-is below */
    }
    return (
      <div className="space-y-0.5 font-mono text-[11px]">
        <div className="break-all text-muted-foreground">{String(input.url ?? "")}</div>
        <div className="text-[10.5px] text-muted-foreground/80">
          {host ? `Later pages on ${host} won't ask again this chat.` : "Not a valid URL."}
        </div>
      </div>
    );
  }
  if (toolName.startsWith("mcp__")) {
    return (
      <div className="space-y-1">
        <div className="text-[10.5px] text-muted-foreground/80">MCP server tool (from .mcp.json)</div>
        <pre className="max-h-40 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed">
          {JSON.stringify(input, null, 2)}
        </pre>
      </div>
    );
  }
  if (toolName === "create_directory" || toolName === "delete_path") {
    return (
      <div className="font-mono text-[11px] text-muted-foreground">
        {String(input.path ?? "")}
      </div>
    );
  }
  return (
    <pre className="overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed">
      {JSON.stringify(input, null, 2)}
    </pre>
  );
}

