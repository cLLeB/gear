import { HugeiconsIcon } from "@hugeicons/react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

type Icon = ComponentProps<typeof HugeiconsIcon>["icon"];

/**
 * What a sidebar view shows when it has nothing to list, or can't reach its
 * tool: an icon, a short title, a plain explanation, and what to do next.
 * One look for every view instead of a different paragraph in each.
 */
export function PanelState({
  icon,
  title,
  children,
  tone = "neutral",
  actions,
}: {
  icon: Icon;
  title: string;
  children?: ReactNode;
  tone?: "neutral" | "error";
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-5 py-7 text-center" data-panel-state={tone}>
      <span className={cn("flex size-9 items-center justify-center rounded-xl", tone === "error" ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground")}>
        <HugeiconsIcon icon={icon} size={17} strokeWidth={1.75} />
      </span>
      <div className="text-[12.5px] font-medium text-foreground">{title}</div>
      {children ? <div className="max-w-64 text-[11.5px] leading-relaxed text-muted-foreground">{children}</div> : null}
      {actions ? <div className="mt-1 flex flex-wrap justify-center gap-1.5">{actions}</div> : null}
    </div>
  );
}

/** The button style for a panel state's actions. */
export const panelStateAction = "rounded-lg border border-border/60 px-2.5 py-1 text-[11.5px] font-medium text-foreground hover:bg-muted";
