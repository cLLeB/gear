import { CheckListIcon, Copy01Icon, FloppyDiskIcon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { MessageResponse } from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { native } from "../lib/native";
import { sendToAi } from "../lib/sendToAi";
import { answerAsk, useAskStore } from "../store/askStore";
import { useChatStore } from "../store/chatStore";
import type { PlanAnswer } from "../tools/plan";

type Output = { approved?: boolean; plan?: string; feedback?: string } | undefined;

export const planFile = (title: string, now = new Date()): string => {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const name = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50).replace(/-+$/, "");
  return `.gear/plans/${day}-${name || "plan"}.md`;
};

async function savePlan(title: string, text: string): Promise<void> {
  const root = useChatStore.getState().live.getWorkspaceRoot()?.replace(/[\\/]+$/, "");
  if (!root) return void toast.info("Open a folder first");
  const file = planFile(title);
  try {
    await native.createDir(`${root}/.gear/plans`).catch(() => {});
    await native.writeFile(`${root}/${file}`, `# ${title}\n\n${text.trim()}\n`);
    toast.success("Plan saved", { description: file, action: { label: "Open", onClick: () => app().openFile(`${root}/${file}`) } });
  } catch (e) {
    toast.error("Couldn't save the plan", { description: String(e) });
  }
}

/** The AI's plan: to read, change, and send back or approve. */
export function PlanCard({ id, input, output }: { id: string; input: { title?: string; plan?: string } | undefined; output: Output }) {
  const waiting = useAskStore((s) => s.pending.some((p) => p.id === id));
  const [text, setText] = useState(input?.plan ?? "");
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  if (!input?.plan) return null;
  const title = input.title || "Plan";
  const shown = waiting ? text : (output?.plan ?? input.plan);
  const answer = (decision: PlanAnswer["decision"]) => {
    const a: PlanAnswer = { decision, plan: text, note: note.trim() };
    answerAsk(id, a);
  };
  // Closed while it waited: nobody is listening to the buttons any more.
  const orphan = !waiting && !output;
  return (
    <div className={waiting ? "flex flex-col gap-2 rounded-xl border border-primary/40 bg-primary/[0.06] px-3 py-2.5" : "flex flex-col gap-2 rounded-xl border border-border/60 bg-card/60 px-3 py-2.5"} data-ai-plan>
      <div className="flex items-center gap-1.5">
        <HugeiconsIcon icon={CheckListIcon} size={14} className="shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{title}</span>
        {output && <span className="shrink-0 text-[10.5px] text-muted-foreground">{output.approved ? "Approved" : output.feedback ? "Changes asked" : "Not approved"}</span>}
        {waiting && (
          <Button type="button" size="sm" variant="ghost" className="h-6 gap-1 rounded-md px-1.5 text-[10.5px]" onClick={() => setEditing(!editing)} aria-pressed={editing} data-ai-plan-edit>
            <HugeiconsIcon icon={PencilEdit02Icon} size={11} />
            {editing ? "Preview" : "Edit"}
          </Button>
        )}
        <Button type="button" size="icon" variant="ghost" className="size-6" title="Copy" aria-label="Copy the plan" onClick={() => void navigator.clipboard.writeText(shown).then(() => toast.success("Copied"))}>
          <HugeiconsIcon icon={Copy01Icon} size={11} />
        </Button>
        <Button type="button" size="icon" variant="ghost" className="size-6" title="Save to the project (.gear/plans)" aria-label="Save the plan" onClick={() => void savePlan(title, shown)}>
          <HugeiconsIcon icon={FloppyDiskIcon} size={11} />
        </Button>
      </div>
      {waiting && editing ? (
        <Textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="max-h-[50vh] min-h-48 font-mono text-[11.5px] leading-relaxed" aria-label="The plan" />
      ) : (
        <div className="max-h-[50vh] overflow-y-auto text-[12px]">
          <MessageResponse>{shown}</MessageResponse>
        </div>
      )}
      {output?.feedback && <div className="border-t border-border/50 pt-1.5 text-[11.5px] text-muted-foreground">You: {output.feedback}</div>}
      {waiting && (
        <>
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && note.trim()) answer("change");
            }}
            placeholder="What should be different?"
            className="h-7 text-[11.5px]"
          />
          <div className="flex flex-wrap justify-end gap-1.5">
            <Button type="button" size="sm" variant="ghost" className="h-7 rounded-lg text-[11px]" disabled={!note.trim()} onClick={() => answer("change")}>
              Ask for changes
            </Button>
            <Button type="button" size="sm" variant="outline" className="h-7 rounded-lg text-[11px]" title="Edits to project files won't ask; commands still do" onClick={() => answer("build-freely")}>
              Build, accept edits
            </Button>
            <Button type="button" size="sm" className="h-7 rounded-lg text-[11px]" title="Asks before each edit and command" onClick={() => answer("build")} data-ai-plan-build>
              Build it
            </Button>
          </div>
        </>
      )}
      {orphan && (
        <div className="flex justify-end">
          <Button type="button" size="sm" className="h-7 rounded-lg text-[11px]" onClick={() => sendToAi({ name: title, text: shown, prompt: "I approve this plan. Build it.", send: true })}>
            Build it
          </Button>
        </div>
      )}
    </div>
  );
}
