import { ArrowDown01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { MODES, normalize, type PermissionMode, setActiveMode, usePermissions } from "../lib/permissions";
import { toast } from "sonner";
import { inputBox } from "@/modules/quick-pick";
import { useAgentSettings } from "../lib/hooks";
import { CAN_BLOCK_NETWORK } from "../lib/sandbox";
import { invoke } from "@tauri-apps/api/core";
import { useChatStore } from "../store/chatStore";
import { usePlanStore } from "../store/planStore";

const TONE: Record<PermissionMode | "plan", string> = {
  ask: "bg-muted text-muted-foreground",
  edits: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
  auto: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
  plan: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
};

function activeMode(): PermissionMode | "plan" {
  return usePlanStore.getState().active ? "plan" : usePermissions.getState().mode;
}

/** Shift+Tab: the next mode, in the order the menu shows. */
export function cycleGearMode(): void {
  const i = MODES.findIndex((m) => m.id === activeMode());
  setActiveMode(MODES[(i + 1) % MODES.length].id);
}

async function switchSandbox(on: boolean): Promise<void> {
  if (on) {
    const no = await invoke<string | null>("sandbox_problem").catch((e) => String(e));
    if (no) return void toast.error("The sandbox isn't available", { description: no });
  }
  usePermissions.getState().setSandbox({ on });
}

/** Asks for something the AI may never do in this project. */
export async function addNeverRule(): Promise<void> {
  const root = useChatStore.getState().live.getWorkspaceRoot();
  if (!root) return void toast.info("Open a folder first");
  const typed = await inputBox({
    title: "Never allow in this project",
    placeholder: "git push   ·   ./.env   ·   Bash(npm publish:*)   ·   Edit(src/generated/**)",
    prompt: "A command, a file or folder (kept from being read and changed), or a rule as in Claude Code",
  });
  const text = typed?.trim();
  if (!text) return;
  const { addNever } = usePermissions.getState();
  if (/^[A-Za-z_][\w*-]*\(.+\)$/.test(text) || text.startsWith("mcp__")) addNever({ rule: text, root });
  else if (/[\\/*]|\.[a-z0-9]+$/i.test(text) && !text.includes(" ")) for (const kind of ["Read", "Edit"]) addNever({ rule: `${kind}(${text})`, root });
  else addNever({ rule: `Bash(${text}:*)`, root });
  toast.success("The AI will never do that here", { description: text });
}

/** What Gear's own agent may do without asking, and the rules added with "Always allow". */
export function GearModePicker() {
  const planning = usePlanStore((s) => s.active);
  const mode = usePermissions((s) => s.mode);
  const rules = usePermissions((s) => s.rules);
  const removeRule = usePermissions((s) => s.removeRule);
  const never = usePermissions((s) => s.never);
  const removeNever = usePermissions((s) => s.removeNever);
  const fromFiles = useAgentSettings((s) => s.deny);
  const sandbox = usePermissions((s) => s.sandbox);
  const sandboxNetwork = usePermissions((s) => s.sandboxNetwork);
  const root = useChatStore((s) => s.live.getWorkspaceRoot());
  const id = planning ? "plan" : mode;
  const here = root ? rules.filter((r) => normalize(r.root) === normalize(root)) : [];
  const refused = root ? never.filter((r) => normalize(r.root) === normalize(root)) : [];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" title="What Gear may do without asking (Shift+Tab to switch)" className={cn("flex h-6 shrink-0 items-center gap-1 rounded-lg px-2 text-[10.5px] font-medium", TONE[id])} data-gear-mode={id}>
          <span className="truncate">{MODES.find((m) => m.id === id)?.name}</span>
          <HugeiconsIcon icon={ArrowDown01Icon} size={10} className="shrink-0 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-68">
        <DropdownMenuLabel className="text-[10.5px] font-normal text-muted-foreground">Permissions · Shift+Tab to switch</DropdownMenuLabel>
        {MODES.map((m) => (
          <DropdownMenuItem key={m.id} onSelect={() => setActiveMode(m.id)} className={cn("flex-col items-start gap-0 text-[12px]", m.id === id && "bg-accent/50")} data-gear-mode-option={m.id}>
            {m.name}
            <span className="text-[10.5px] text-muted-foreground">{m.detail}</span>
          </DropdownMenuItem>
        ))}
        {here.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[10.5px] font-normal text-muted-foreground">Always allowed in this project · click to remove</DropdownMenuLabel>
            <div className="max-h-40 overflow-y-auto">
              {here.map((r) => (
                <DropdownMenuItem
                  key={`${r.tool}:${r.prefix ?? ""}`}
                  onSelect={(e) => {
                    e.preventDefault();
                    removeRule(r);
                  }}
                  className="gap-2 text-[11px]"
                >
                  <span className="min-w-0 flex-1 truncate font-mono">{r.prefix ? `${r.prefix} …` : r.tool.replace(/^mcp__/, "").replace("__", " · ")}</span>
                  <HugeiconsIcon icon={Cancel01Icon} size={11} className="shrink-0 text-muted-foreground" />
                </DropdownMenuItem>
              ))}
            </div>
          </>
        )}
        {(refused.length > 0 || fromFiles.length > 0) && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[10.5px] font-normal text-muted-foreground">Never allowed, in every mode</DropdownMenuLabel>
            <div className="max-h-40 overflow-y-auto">
              {refused.map((r) => (
                <DropdownMenuItem
                  key={r.rule}
                  onSelect={(e) => {
                    e.preventDefault();
                    removeNever(r);
                  }}
                  className="gap-2 text-[11px]"
                  title="Click to remove"
                >
                  <span className="min-w-0 flex-1 truncate font-mono">{r.rule}</span>
                  <HugeiconsIcon icon={Cancel01Icon} size={11} className="shrink-0 text-muted-foreground" />
                </DropdownMenuItem>
              ))}
              {fromFiles.map((r) => (
                <div key={`${r.base}:${r.text}`} className="truncate px-2 py-1 font-mono text-[11px] text-muted-foreground" title="From a settings file">
                  {r.text}
                </div>
              ))}
            </div>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={sandbox} onCheckedChange={(on) => void switchSandbox(on)} onSelect={(e) => e.preventDefault()} className="text-[11.5px]" title={`Commands can read, but change files in the project only.${CAN_BLOCK_NETWORK ? " They run without asking when edits do." : " The network stays available to them."}`} data-ai-sandbox>
          Sandbox commands
        </DropdownMenuCheckboxItem>
        {sandbox && CAN_BLOCK_NETWORK && (
          <DropdownMenuCheckboxItem checked={sandboxNetwork} onCheckedChange={(network) => usePermissions.getState().setSandbox({ network })} onSelect={(e) => e.preventDefault()} className="text-[11.5px]" title="Commands then ask first again">
            …with network access
          </DropdownMenuCheckboxItem>
        )}
        <DropdownMenuItem onSelect={() => void addNeverRule()} className="text-[11.5px]">
          Never allow…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
