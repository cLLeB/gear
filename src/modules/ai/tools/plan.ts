// A written plan the user reads, changes and approves before anything is built.

import { tool } from "ai";
import { z } from "zod";
import { setActiveMode } from "../lib/permissions";
import { askUser } from "../store/askStore";
import { usePlanStore } from "../store/planStore";
import type { ToolContext } from "./context";

/** What the card sends back through the question store. */
export type PlanAnswer = { decision: "build" | "build-freely" | "change"; plan: string; note: string };

export function buildPlanTools(ctx: ToolContext) {
  return {
    present_plan: tool({
      description:
        "Show the user your plan for a task and wait for their decision. They can edit the text, approve it, or ask for changes. Use it when plan mode is on, or when they ask for a plan first. Look into the code before you call it: name the real files and functions, say what changes in each and how you will check the result, and leave out what is obvious. Once it is approved, plan mode is off and you carry it out right away.",
      inputSchema: z.object({
        title: z.string().min(1).describe("What the plan is for, in a few words."),
        plan: z.string().min(1).describe("The whole plan in Markdown."),
      }),
      execute: async ({ plan }, { toolCallId, abortSignal }) => {
        const a = (await askUser(toolCallId, ctx.getSessionId(), abortSignal)) as PlanAnswer | null;
        if (!a) return { approved: false, note: "The user closed the plan without a decision. Stop here and ask what they want." };
        if (a.decision === "change") return { approved: false, feedback: a.note, note: "Work the feedback in and call present_plan again. Build nothing yet." };
        const dropped = usePlanStore.getState().queue.length;
        setActiveMode(a.decision === "build-freely" ? "edits" : "ask");
        const edited = a.plan.trim() !== plan.trim();
        return {
          approved: true,
          ...(edited ? { plan: a.plan, note: "The user changed the plan. Follow this version." } : {}),
          ...(a.note ? { feedback: a.note } : {}),
          ...(dropped ? { queued_edits: "The edits queued while planning were dropped. Make them again where the plan needs them." } : {}),
          next: "Plan mode is off. Build it now, keep todo_write up to date, and check the result as the plan says.",
        };
      },
    }),
  } as const;
}
