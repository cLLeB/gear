// A Claude Code / Codex / Gemini chat in its own copy of the project (a git
// worktree), so chats working side by side don't edit the same files. Chosen
// before the first message; its changes are brought over once looked at.

import { GitBranchIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { CopyBar } from "../components/AgentsMenu";
import { bringOverFrom, type CopyHolder, reviewCopyOf } from "../lib/worktreeAgent";
import { titleFor } from "./history";
import { useAcpStore } from "./store";

/** The chat shown, as the copy's owner. */
function holder(): CopyHolder | null {
  const s = useAcpStore.getState();
  if (!s.copy) return null;
  const title = (s.viewing ? s.history.find((h) => h.id === s.viewing)?.title : undefined) ?? titleFor(s.items);
  return { title, copy: s.copy };
}

const bring = async (): Promise<boolean> => {
  const h = holder();
  return h ? bringOverFrom(h, (base) => useAcpStore.getState().copyMoved(base)) : false;
};

/** In the empty chat: work in the project itself, or in a copy of it. */
export function OwnCopySwitch() {
  const on = useAcpStore((s) => !!s.copy);
  const [making, setMaking] = useState(false);
  const flip = async () => {
    setMaking(true);
    try {
      await useAcpStore.getState().ownCopy(!on);
    } finally {
      setMaking(false);
    }
  };
  return (
    <button
      type="button"
      disabled={making}
      onClick={() => void flip()}
      aria-pressed={on}
      data-acp-own-copy={on ? "on" : "off"}
      title={on ? "Work in the project itself instead" : "Make a git worktree for this chat, so other chats and your own edits aren't disturbed"}
      className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] disabled:opacity-60", on ? "border-primary/50 bg-primary/10 text-foreground" : "border-border/60 text-muted-foreground hover:border-primary/40 hover:text-foreground")}
    >
      <HugeiconsIcon icon={on ? Tick02Icon : GitBranchIcon} size={12} />
      {making ? (on ? "Going back to the project…" : "Making a copy…") : on ? "Works in its own copy" : "Work in its own copy"}
    </button>
  );
}

/** Above the message box while the chat has its own copy. */
export function AgentCopyBar() {
  const copy = useAcpStore((s) => s.copy);
  const busy = useAcpStore((s) => s.status === "working" || s.status === "starting");
  if (!copy) return null;
  return (
    <CopyBar
      copy={copy}
      busy={busy}
      look={() => {
        const h = holder();
        if (h) void reviewCopyOf(h, bring);
      }}
      bring={() => void bring()}
    />
  );
}
