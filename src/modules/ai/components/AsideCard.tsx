import { BubbleChatQuestionIcon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { MessageResponse } from "@/components/ai-elements/message";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { closeAside, useAside } from "../lib/aside";
import { sendToAi } from "../lib/sendToAi";

/** The answer to a question asked on the side, over the message box. */
export function AsideCard({ sessionId }: { sessionId: string }) {
  const a = useAside((s) => s.aside);
  if (!a || a.chat !== sessionId) return null;
  return (
    <div className="mx-2 mb-2 flex flex-col gap-1.5 rounded-xl border border-primary/30 bg-card px-2.5 py-2 text-[12px] shadow-sm" data-ai-aside={a.state}>
      <div className="flex items-start gap-1.5">
        <HugeiconsIcon icon={BubbleChatQuestionIcon} size={13} className="mt-0.5 shrink-0 text-primary" />
        <span className="line-clamp-2 min-w-0 flex-1 font-medium">{a.title}</span>
        <button type="button" aria-label="Close" title="Close; it isn't kept in the chat" onClick={closeAside} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground">
          <HugeiconsIcon icon={Cancel01Icon} size={11} />
        </button>
      </div>
      <div className="max-h-[35vh] overflow-y-auto">
        {a.answer ? <MessageResponse streaming={a.state === "answering"}>{a.answer}</MessageResponse> : <Shimmer duration={1.2}>Answering…</Shimmer>}
      </div>
      {a.state === "done" && (
        <div className="flex justify-end">
          <button
            type="button"
            className="text-[10.5px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
            onClick={() => {
              sendToAi({ name: "Side question", text: `Q: ${a.title}\n\nA: ${a.answer}` });
              closeAside();
            }}
          >
            Attach to the next message
          </button>
        </div>
      )}
    </div>
  );
}
