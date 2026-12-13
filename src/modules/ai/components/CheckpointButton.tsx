import { Undo02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { confirmPick } from "@/modules/quick-pick/store";
import { filesSince, hasChangesSince, restoreTo, useCheckpoints } from "../lib/checkpoints";

const name = (p: string) => p.replace(/\\/g, "/").split("/").pop() ?? p;

/**
 * Under a message you sent: put every file the AI changed since then back as
 * it was. Only shown when something changed after this message.
 */
export function CheckpointButton({ checkpoint }: { checkpoint: number | undefined }) {
  useCheckpoints((s) => s.version);
  if (checkpoint === undefined || !hasChangesSince(checkpoint)) return null;
  const onRestore = async () => {
    const files = filesSince(checkpoint);
    const list = files.slice(0, 4).map((f) => name(f.path)).join(", ") + (files.length > 4 ? ` and ${files.length - 4} more` : "");
    const ok = await confirmPick(
      `Restore ${files.length} ${files.length === 1 ? "file" : "files"} to before this message?`,
      "Restore",
      `${list}. Files the AI created are deleted. Rewind keeps the current versions.`,
    );
    if (!ok) return;
    try {
      const n = await restoreTo(checkpoint);
      toast.success(`Restored ${n} ${n === 1 ? "file" : "files"} to before that message`);
    } catch (e) {
      toast.error("Couldn't restore", { description: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <button
      type="button"
      onClick={() => void onRestore()}
      title="Put the files the AI changed since this message back as they were"
      className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover/msg:opacity-100 focus-visible:opacity-100"
      data-checkpoint={checkpoint}
    >
      <HugeiconsIcon icon={Undo02Icon} size={11} />
      Restore to here
    </button>
  );
}
