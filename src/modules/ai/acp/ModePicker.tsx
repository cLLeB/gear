import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useAcpStore } from "./store";

/** Tints for the modes Claude Code offers; anything else stays neutral. */
function tone(id: string): string {
  if (/bypass/i.test(id)) return "bg-red-500/12 text-red-600 dark:text-red-400";
  if (/plan/i.test(id)) return "bg-sky-500/12 text-sky-600 dark:text-sky-400";
  if (/accept|auto|bypass|yolo/i.test(id)) return "bg-amber-500/12 text-amber-600 dark:text-amber-400";
  return "bg-muted text-muted-foreground";
}

/** The agent's mode (ask before edits, accept edits, plan…), next to the composer. */
export function ModePicker() {
  const engine = useAcpStore((s) => s.engine);
  const modes = useAcpStore((s) => s.modes);
  const modeId = useAcpStore((s) => s.modeId);
  const setMode = useAcpStore((s) => s.setMode);
  if (engine === "gear" || modes.length < 2) return null;
  const current = modes.find((m) => m.id === modeId) ?? modes[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title="Agent mode (Shift+Tab to switch)"
          className={cn("flex h-6 max-w-36 shrink-0 items-center gap-1 rounded-lg px-2 text-[10.5px] font-medium", tone(current.id))}
          data-acp-mode={current.id}
        >
          <span className="truncate">{current.name}</span>
          <HugeiconsIcon icon={ArrowDown01Icon} size={10} className="shrink-0 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-56">
        <DropdownMenuLabel className="text-[10.5px] font-normal text-muted-foreground">Mode · Shift+Tab to switch</DropdownMenuLabel>
        {modes.map((m) => (
          <DropdownMenuItem key={m.id} onSelect={() => setMode(m.id)} className={cn("text-[12px]", m.id === current.id && "font-medium text-primary")}>
            {m.name}
            {/bypass/i.test(m.id) && <span className="ml-auto text-[10px] text-red-500">no prompts</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
