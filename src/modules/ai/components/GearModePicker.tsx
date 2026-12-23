import { ArrowDown01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { MODES, normalize, type PermissionMode, setActiveMode, usePermissions } from "../lib/permissions";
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

/** What Gear's own agent may do without asking, and the rules added with "Always allow". */
export function GearModePicker() {
  const planning = usePlanStore((s) => s.active);
  const mode = usePermissions((s) => s.mode);
  const rules = usePermissions((s) => s.rules);
  const removeRule = usePermissions((s) => s.removeRule);
  const root = useChatStore((s) => s.live.getWorkspaceRoot());
  const id = planning ? "plan" : mode;
  const here = root ? rules.filter((r) => normalize(r.root) === normalize(root)) : [];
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
