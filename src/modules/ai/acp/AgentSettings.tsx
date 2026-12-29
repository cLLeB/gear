// The agent's own session settings next to the composer: Claude Code's model,
// effort and fast mode, as the agent offers them.

import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { choicesOf, type ConfigOption } from "./protocol";
import { useAcpStore } from "./store";

/** What the trigger says: the model's name, the effort level unless it's the default. */
export function settingLabel(o: ConfigOption): string {
  if (o.type === "boolean") return o.name;
  const current = choicesOf(o).find((c) => c.value === o.currentValue);
  const name = current?.name.replace(/\s*\(recommended\)$/i, "") ?? String(o.currentValue);
  if (o.id === "model" || o.category === "model") return name === "Default" && current?.description ? current.description : name;
  return current?.value === "default" ? o.name : name;
}

function Setting({ o }: { o: ConfigOption }) {
  const set = useAcpStore((s) => s.setConfigOption);
  const on = o.currentValue === true || o.currentValue === "on";
  const label = settingLabel(o);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn("h-5.5 my-1 max-w-32 shrink gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground", o.type === "boolean" && on && "text-primary")}
          title={`${o.name}: ${o.type === "boolean" ? (on ? "on" : "off") : label}${o.description ? ` · ${o.description}` : ""}`}
          data-acp-setting={o.id}
        >
          <span className="truncate">{label}</span>
          <HugeiconsIcon icon={ArrowDown01Icon} size={11} strokeWidth={2} className="shrink-0 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="max-h-80 w-64 overflow-y-auto p-1">
        <DropdownMenuLabel className="text-[10.5px] font-normal text-muted-foreground">{o.description || o.name}</DropdownMenuLabel>
        {o.type === "boolean" ? (
          <DropdownMenuItem onSelect={() => set(o.id, !on)} className="text-[12px]">
            {on ? `Turn ${o.name.toLowerCase()} off` : `Turn ${o.name.toLowerCase()} on`}
          </DropdownMenuItem>
        ) : (
          choicesOf(o).map((c) => (
            <DropdownMenuItem key={c.value} onSelect={() => set(o.id, c.value)} className={cn("flex items-start gap-2 text-[12px]", c.value === o.currentValue && "bg-accent/50")} data-acp-choice={c.value}>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{c.name}</span>
                {c.description ? <span className="truncate text-[10px] text-muted-foreground">{c.description}</span> : null}
              </span>
              {c.value === o.currentValue && <HugeiconsIcon icon={Tick02Icon} size={12} className="mt-0.5 shrink-0 text-primary" />}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Every setting the agent offers except its mode, which ModePicker shows. */
export function AgentSettings() {
  const engine = useAcpStore((s) => s.engine);
  const options = useAcpStore((s) => s.configOptions);
  if (engine === "gear") return null;
  return (
    <>
      {options
        .filter((o) => o.id !== "mode" && o.category !== "mode" && (o.type === "boolean" || choicesOf(o).length > 1))
        .map((o) => (
          <Setting key={o.id} o={o} />
        ))}
    </>
  );
}
