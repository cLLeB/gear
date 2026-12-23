import { reviewChanges, useReview } from "./review";

/** Next to the commit box: a second look before committing. */
export function ReviewButton() {
  const running = useReview((s) => s.running);
  return (
    <button
      type="button"
      disabled={running}
      onClick={() => void reviewChanges("changes")}
      title="Have the AI look for bugs in the staged changes, or in all of them when nothing is staged. Findings are listed in Problems."
      className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60"
      data-ai-review
    >
      {running ? "Reviewing…" : "Review with AI"}
    </button>
  );
}
