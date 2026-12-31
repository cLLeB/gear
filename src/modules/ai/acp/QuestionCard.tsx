// A form the agent waits on: Claude Code's questions (its AskUserQuestion
// tool, with options and an "Other" answer), or an MCP server asking for input.

import { HelpCircleIcon, Key01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { AiMessageResponse } from "../components/AiChat";
import { type FormField, formContent, formFields, openablePage, signInServer } from "./protocol";
import { useAcpStore } from "./store";

type Values = Record<string, string | string[] | boolean>;

function Field({ f, value, set, single }: { f: FormField; value: Values[string] | undefined; set: (v: Values[string]) => void; single: boolean }) {
  const [hover, setHover] = useState<string | null>(null);
  const picked = (v: string) => (Array.isArray(value) ? value.includes(v) : value === v);
  if (f.kind === "one" || f.kind === "many") {
    const shown = f.choices.find((c) => c.value === (hover ?? (typeof value === "string" ? value : Array.isArray(value) ? value[value.length - 1] : "")))?.preview;
    return (
      <div className="space-y-1" data-acp-question-field={f.key}>
        {/* One question: its text is the card's message. */}
        {!single && f.description && <div className="text-[12px] font-medium">{f.description}</div>}
        {f.kind === "many" && <div className="text-[10.5px] text-muted-foreground">Pick any</div>}
        <div className="flex flex-col gap-1">
          {f.choices.map((c, i) => (
            <button
              key={c.value}
              type="button"
              data-acp-choice={c.value}
              onMouseEnter={() => setHover(c.value)}
              onMouseLeave={() => setHover(null)}
              onClick={() => {
                if (f.kind === "one") set(value === c.value ? "" : c.value);
                else {
                  const now = Array.isArray(value) ? value : [];
                  set(now.includes(c.value) ? now.filter((x) => x !== c.value) : [...now, c.value]);
                }
              }}
              className={cn(
                "flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors",
                picked(c.value) ? "border-primary/60 bg-primary/10" : "border-border/60 bg-background/50 hover:bg-muted",
              )}
            >
              <span className={cn("mt-px flex size-4 shrink-0 items-center justify-center border text-[9.5px]", f.kind === "many" ? "rounded" : "rounded-full", picked(c.value) ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground")}>
                {picked(c.value) ? "✓" : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-[12px] font-medium">{c.label}</span>
                {c.description && <span className="block text-[11px] text-muted-foreground">{c.description}</span>}
              </span>
            </button>
          ))}
        </div>
        {shown && <pre className="max-h-48 overflow-auto rounded-md border border-border/50 bg-background/70 px-2 py-1.5 font-mono text-[10.5px] leading-snug" data-acp-choice-preview>{shown}</pre>}
      </div>
    );
  }
  if (f.kind === "bool")
    return (
      <label className="flex items-center gap-2 text-[12px]" data-acp-question-field={f.key}>
        <input type="checkbox" checked={value === true} onChange={(e) => set(e.target.checked)} className="size-3.5 accent-primary" />
        {f.title}
        {f.description && <span className="text-[11px] text-muted-foreground">{f.description}</span>}
      </label>
    );
  // Claude Code's "Other" box under a question, or a plain field of an MCP server's form.
  const other = f.title === "Other";
  return (
    <label className="block space-y-0.5" data-acp-question-field={f.key}>
      {!other && <span className="block text-[11.5px] font-medium">{f.title}</span>}
      <input
        type={f.kind === "number" ? "number" : "text"}
        value={typeof value === "string" ? value : ""}
        onChange={(e) => set(e.target.value)}
        placeholder={other ? (f.description ?? "Or type your own answer") : f.description}
        className="w-full rounded-lg border border-border/60 bg-background/60 px-2.5 py-1 text-[12px] outline-none focus:border-primary/60"
      />
    </label>
  );
}

export function Questions() {
  const questions = useAcpStore((s) => s.questions);
  const q = questions[0];
  if (q?.request.mode === "url") return <PageRequest key={q.id} q={q} waiting={questions.length - 1} />;
  // Keyed: each question starts with nothing picked.
  return q ? <QuestionForm key={q.id} q={q} waiting={questions.length - 1} /> : null;
}

/** A page the agent wants the user to open: an MCP server's sign-in. Never opened without a click. */
function PageRequest({ q, waiting }: { q: ReturnType<typeof useAcpStore.getState>["questions"][number]; waiting: number }) {
  const answer = useAcpStore((s) => s.answerQuestion);
  const page = openablePage(q.request.url);
  const server = signInServer(q.request.message);
  const open = () => {
    if (!page) return;
    void openUrl(page.href).then(
      () => answer(q.id, { action: "accept" }),
      () => toast.error("Couldn't open the browser", { description: page.href }),
    );
  };
  return (
    <div className="mx-2 mb-2 overflow-hidden rounded-xl border border-sky-500/40 bg-sky-500/[0.06] shadow-sm" data-acp-question data-acp-signin={server ?? ""}>
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <HugeiconsIcon icon={Key01Icon} size={14} className="shrink-0 text-sky-500" />
        <span className="text-[12px] font-semibold">{server ? `Sign in to ${server}` : "A page to open"}</span>
        {waiting > 0 && <span className="ml-auto text-[10.5px] text-muted-foreground">+{waiting} waiting</span>}
      </div>
      <div className="space-y-1 px-3 pb-2 pt-1 text-[12px] leading-relaxed">
        <div>{server ? `The ${server} MCP server needs you to sign in before Claude Code can use its tools.` : q.request.message}</div>
        {page && (
          <div className="truncate text-[11px] text-muted-foreground" title={page.href}>
            Opens {page.host} in your browser
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-sky-500/20 bg-background/40 px-2.5 py-2">
        <button type="button" data-acp-signin-open disabled={!page} onClick={open} className="rounded-lg bg-primary px-2.5 py-1 text-[11.5px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
          {server ? "Sign in" : "Open"}
        </button>
        <button type="button" data-acp-question-skip onClick={() => answer(q.id, { action: "decline" })} className="rounded-lg border border-border/70 px-2.5 py-1 text-[11.5px] font-medium hover:bg-muted">
          Not now
        </button>
      </div>
    </div>
  );
}

function QuestionForm({ q, waiting }: { q: ReturnType<typeof useAcpStore.getState>["questions"][number]; waiting: number }) {
  const answer = useAcpStore((s) => s.answerQuestion);
  const [values, setValues] = useState<Values>({});
  const fields = formFields(q.request.requestedSchema);
  // Claude Code's questions come as a choice and its "Other" box.
  const single = fields.filter((f) => f.kind === "one" || f.kind === "many").length <= 1;
  const content = formContent(fields, values);
  const missing = fields.some((f) => f.required && content[f.key] === undefined);
  const send = (response: Parameters<typeof answer>[1]) => answer(q.id, response);
  return (
    <div className="mx-2 mb-2 overflow-hidden rounded-xl border border-sky-500/40 bg-sky-500/[0.06] shadow-sm" data-acp-question>
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <HugeiconsIcon icon={HelpCircleIcon} size={14} className="shrink-0 text-sky-500" />
        <span className="text-[12px] font-semibold">{fields.find((f) => f.kind === "one" || f.kind === "many")?.title ?? "A question for you"}</span>
        {waiting > 0 && <span className="ml-auto text-[10.5px] text-muted-foreground">+{waiting} waiting</span>}
      </div>
      <div className="max-h-[26rem] space-y-2.5 overflow-y-auto px-3 pb-2 pt-1">
        <div className="text-[12.5px] leading-relaxed">
          <AiMessageResponse>{q.request.message}</AiMessageResponse>
        </div>
        {fields.map((f) => (
          <Field key={f.key} f={f} single={single} value={values[f.key]} set={(v) => setValues((s) => ({ ...s, [f.key]: v }))} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-sky-500/20 bg-background/40 px-2.5 py-2">
        <button
          type="button"
          data-acp-question-send
          disabled={missing || Object.keys(content).length === 0}
          onClick={() => send({ action: "accept", content })}
          className="rounded-lg bg-primary px-2.5 py-1 text-[11.5px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          Answer
        </button>
        <button type="button" data-acp-question-skip onClick={() => send({ action: "decline" })} className="rounded-lg border border-border/70 px-2.5 py-1 text-[11.5px] font-medium hover:bg-muted">
          Skip
        </button>
      </div>
    </div>
  );
}
