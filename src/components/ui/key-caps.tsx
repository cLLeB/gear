import { cn } from "@/lib/utils";

/**
 * A keyboard shortcut as small keycaps ("Ctrl" "Shift" "T"), the way people
 * read them. `keys` is the space-separated label the shortcut registry gives.
 */
export function KeyCaps({ keys, className }: { keys: string; className?: string }) {
  const parts = keys.split(" ").filter(Boolean);
  if (parts.length === 0) return null;
  return (
    <span className={cn("ml-auto flex shrink-0 items-center gap-0.5", className)} aria-label={parts.join("+")}>
      {parts.map((key, i) => (
        <kbd
          key={i}
          className="min-w-[18px] rounded-[5px] border border-border/70 bg-muted/50 px-1 py-px text-center font-sans text-[10px] font-medium leading-4 text-muted-foreground"
        >
          {key}
        </kbd>
      ))}
    </span>
  );
}
