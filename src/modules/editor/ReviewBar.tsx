import { Button } from "@/components/ui/button";
import { sendToAi } from "@/modules/ai/lib/sendToAi";
import { clearReview, reviewText, useReview } from "./lib/reviewStore";

/** Under a diff once there are comments: sends them to the AI together. */
export function ReviewBar({ beforeSend }: { /** Runs first, e.g. to refuse the change the comments are about. */ beforeSend?: () => void }) {
  const comments = useReview((s) => s.comments);
  if (!comments.length) return null;
  const files = new Set(comments.map((c) => c.path)).size;
  const count = `${comments.length} comment${comments.length === 1 ? "" : "s"}`;
  const send = (now: boolean) => {
    beforeSend?.();
    sendToAi({ name: `${count} on the changes`, text: reviewText(comments), prompt: "I reviewed the changes. Go through my comments and address each one; if you disagree with one, say why.", send: now });
    clearReview();
  };
  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-border/60 bg-card/60 px-3 py-1.5 text-[11.5px]" data-review-bar>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {count}
        {files > 1 ? ` in ${files} files` : ""}
      </span>
      <Button size="sm" variant="ghost" className="h-6 rounded-md px-2 text-[11px]" onClick={clearReview}>
        Discard
      </Button>
      <Button size="sm" variant="ghost" className="h-6 rounded-md px-2 text-[11px]" onClick={() => send(false)} title="Puts them in the message box, to add something first">
        Add to message
      </Button>
      <Button size="sm" className="h-6 rounded-md px-2 text-[11px]" onClick={() => send(true)}>
        Send to the AI
      </Button>
    </div>
  );
}
