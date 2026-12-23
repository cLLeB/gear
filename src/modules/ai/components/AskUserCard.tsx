// The agent's question to the user: options to click, or an answer to type.

import { BubbleChatQuestionIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { answerAsk, type AskAnswers, type AskQuestion, useAskStore } from "../store/askStore";

type Output = { answers?: AskAnswers; skipped?: boolean } | undefined;

export function AskUserCard({ id, input, output }: { id: string; input: { questions?: AskQuestion[] } | undefined; output: Output }) {
  const waiting = useAskStore((s) => s.pending.some((p) => p.id === id));
  const questions = (input?.questions ?? []).filter((q) => q?.question && Array.isArray(q.options));
  if (!questions.length) return null;
  if (!waiting) return <Answered questions={questions} output={output} />;
  return <Form id={id} questions={questions} />;
}

function Answered({ questions, output }: { questions: AskQuestion[]; output: Output }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-border/60 bg-card/60 px-3 py-2 text-[11.5px]" data-ai-asked>
      {questions.map((q) => (
        <div key={q.question}>
          <div className="text-muted-foreground">{q.question}</div>
          <div className="font-medium">{output?.answers?.[q.question] ?? (output?.skipped ? "Skipped" : "Not answered")}</div>
        </div>
      ))}
    </div>
  );
}

function Form({ id, questions }: { id: string; questions: AskQuestion[] }) {
  const [picked, setPicked] = useState<Record<number, string[]>>({});
  const [typed, setTyped] = useState<Record<number, string>>({});
  const answerFor = (i: number) => {
    const own = typed[i]?.trim();
    // A typed answer replaces a single choice and adds to several.
    if (own) return [...(questions[i].multiple ? (picked[i] ?? []) : []), own].join(", ");
    return (picked[i] ?? []).join(", ");
  };
  const complete = questions.every((_, i) => answerFor(i));
  const submit = (p = picked) => {
    const value = (i: number) => {
      const own = typed[i]?.trim();
      const chosen = p[i] ?? [];
      return own ? [...(questions[i].multiple ? chosen : []), own].join(", ") : chosen.join(", ");
    };
    answerAsk(id, Object.fromEntries(questions.map((q, i) => [q.question, value(i)])));
  };
  const toggle = (i: number, label: string) => {
    const q = questions[i];
    const now = picked[i] ?? [];
    const next = { ...picked, [i]: q.multiple ? (now.includes(label) ? now.filter((l) => l !== label) : [...now, label]) : [label] };
    setPicked(next);
    // One simple question: the click is the answer.
    if (questions.length === 1 && !q.multiple && !typed[i]?.trim()) submit(next);
  };
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-primary/[0.06] px-3 py-2.5" data-ai-ask>
      {questions.map((q, i) => (
        <div key={q.question} className="flex flex-col gap-1.5">
          <div className="flex items-start gap-1.5 text-[12.5px] font-medium">
            <HugeiconsIcon icon={BubbleChatQuestionIcon} size={14} className="mt-0.5 shrink-0 text-primary" />
            {q.question}
          </div>
          {q.options.map((o) => {
            const on = (picked[i] ?? []).includes(o.label);
            return (
              <button
                key={o.label}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(i, o.label)}
                className={cn("flex items-start gap-2 rounded-lg border border-border/60 bg-background/50 px-2.5 py-1.5 text-left hover:border-primary/40 hover:bg-muted/50", on && "border-primary/60 bg-primary/10")}
                data-ai-ask-option
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px]">{o.label}</span>
                  {o.description && <span className="block text-[10.5px] leading-snug text-muted-foreground">{o.description}</span>}
                </span>
                {on && <HugeiconsIcon icon={Tick02Icon} size={13} strokeWidth={2} className="mt-0.5 shrink-0 text-primary" />}
              </button>
            );
          })}
          <Input
            value={typed[i] ?? ""}
            onChange={(e) => setTyped({ ...typed, [i]: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && complete) submit();
            }}
            placeholder="Or type your own answer"
            className="h-7 text-[11.5px]"
          />
        </div>
      ))}
      <div className="flex justify-end gap-1.5">
        <Button type="button" size="sm" variant="ghost" className="h-7 rounded-lg text-[11px]" onClick={() => answerAsk(id, null)}>
          Skip
        </Button>
        <Button type="button" size="sm" className="h-7 rounded-lg text-[11px]" disabled={!complete} onClick={() => submit()} data-ai-ask-send>
          Answer
        </Button>
      </div>
    </div>
  );
}
