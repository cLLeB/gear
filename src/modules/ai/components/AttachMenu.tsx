import { Add01Icon, Alert02Icon, CheckmarkCircle02Icon, ComputerIcon, File01Icon, GitCompareIcon, PlayIcon, TerminalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ComponentProps, useRef } from "react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { type Attachment, editorProblems, lastTerminalOutput, runPanelOutput, uncommittedDiff } from "../lib/attachSources";
import { ACCEPTED_FILES, useComposer } from "../lib/composer";
import { canCapture, captureScreen } from "../lib/capture";
import { chooseCheck } from "./CheckStrip";

type Icon = ComponentProps<typeof HugeiconsIcon>["icon"];

/** The composer's + menu: files, and the context that would otherwise need copying. */
export function AttachMenu() {
  const c = useComposer();
  const fileInput = useRef<HTMLInputElement>(null);
  const attach = async (get: () => Attachment | null | Promise<Attachment | null>, empty: string) => {
    const a = await get();
    if (!a) return void toast.info(empty);
    c.attachText(a.name, a.text);
    c.textareaRef.current?.focus();
  };
  const item = (icon: Icon, label: string, onSelect: () => void) => (
    <DropdownMenuItem onSelect={onSelect} className="gap-2 text-[12px]">
      <HugeiconsIcon icon={icon} size={13} className="text-muted-foreground" />
      {label}
    </DropdownMenuItem>
  );
  return (
    <>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={ACCEPTED_FILES}
        className="hidden"
        onChange={(e) => {
          void c.addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="Attach context" title="Attach context" className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" data-ai-attach>
            <HugeiconsIcon icon={Add01Icon} size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="w-56">
          {item(TerminalIcon, "Last terminal output", () => void attach(lastTerminalOutput, "No finished terminal command to attach yet"))}
          {item(PlayIcon, "Run panel output", () => void attach(runPanelOutput, "Nothing has run in the Run panel yet"))}
          {item(Alert02Icon, "Problems in this file", () => void attach(editorProblems, "No problems in the open file"))}
          {item(GitCompareIcon, "Uncommitted changes (diff)", () => void attach(uncommittedDiff, "No uncommitted changes, or not a git repository"))}
          <DropdownMenuSeparator />
          {item(CheckmarkCircle02Icon, "Check after AI edits…", () => void chooseCheck())}
          {canCapture() &&
            item(ComputerIcon, "Screenshot of a window or screen…", () =>
              void captureScreen().then(
                (f) => f && void c.addFiles([f]),
                (e) => toast.error("Couldn't take a screenshot", { description: String(e) }),
              ),
            )}
          {item(File01Icon, "Files, images or PDFs…", () => fileInput.current?.click())}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
