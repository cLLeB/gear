import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { ENCODINGS, reopenWithEncoding, saveWithEncoding, useEncoding } from "@/modules/editor/encoding";

/** The open file's encoding; its menu reads or saves the file in another one. */
export function EncodingPicker({ path }: { path: string }) {
  const current = useEncoding(path);
  if (!current) return null;
  const list = (run: (path: string, encoding: string) => Promise<void>) =>
    ENCODINGS.map((e) => (
      <DropdownMenuItem key={e.label} className={cn("text-[12px]", e.label === current && "bg-accent/50")} onSelect={() => void run(path, e.label)}>
        {e.label}
        {e.note && <span className="ml-auto pl-4 text-[10.5px] text-muted-foreground">{e.note}</span>}
      </DropdownMenuItem>
    ));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title="File encoding: read or save it in another one"
          className={cn("shrink-0 rounded px-1.5 py-0.5 text-[11px] hover:bg-accent/40 hover:text-foreground", current === "UTF-8" ? "text-muted-foreground" : "text-foreground")}
          data-encoding
        >
          {current}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[180px]">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="text-[12px]">Save with encoding</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-72 min-w-[200px] overflow-auto">{list(saveWithEncoding)}</DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="text-[12px]">Reopen with encoding</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-72 min-w-[200px] overflow-auto">{list(reopenWithEncoding)}</DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
