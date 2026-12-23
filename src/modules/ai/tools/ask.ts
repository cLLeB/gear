import { tool } from "ai";
import { z } from "zod";
import { askUser } from "../store/askStore";
import type { ToolContext } from "./context";

export function buildAskTools(ctx: ToolContext) {
  return {
    ask_user: tool({
      description:
        "Ask the user up to 4 multiple-choice questions and wait for the answers. Use it when a decision is genuinely theirs (scope, trade-offs, naming, destructive choices) and a wrong guess would waste work. Don't use it for things you can find out yourself, or to ask permission: tools do that. Put the option you recommend first and end its label with \"(Recommended)\". The user can always type their own answer.",
      inputSchema: z.object({
        questions: z
          .array(
            z.object({
              question: z.string().min(1),
              options: z
                .array(z.object({ label: z.string().min(1), description: z.string().optional().describe("What picking this means.") }))
                .min(2)
                .max(4),
              multiple: z.boolean().optional().describe("Allow several options."),
            }),
          )
          .min(1)
          .max(4),
      }),
      execute: async (_input, { toolCallId, abortSignal }) => {
        const answers = await askUser(toolCallId, ctx.getSessionId(), abortSignal);
        return answers ? { answers } : { skipped: true, note: "The user skipped the questions. Use your best judgement and say what you assumed." };
      },
    }),
  } as const;
}
