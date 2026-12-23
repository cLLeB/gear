import { toast } from "sonner";
import { inputBox, quickPick } from "@/modules/quick-pick";
import { useChatStore } from "../store/chatStore";
import { addSchedule, describeWhen, parseWhen, patchSchedule, removeSchedule, runSchedule, type Schedule, useSchedules } from "./schedules";

const EXAMPLES = "30m check the deploy   ·   daily at 9 summarise yesterday's commits   ·   weekdays 18:00 run the tests";

/** /loop: the same prompt again and again in this chat. Returns what to tell the user. */
export function startLoop(text: string): string {
  const chat = useChatStore.getState().activeSessionId;
  if (!chat) return "Open a chat first";
  const mine = useSchedules.getState().list.filter((s) => s.chat === chat);
  if (/^(stop|off|clear)$/i.test(text)) {
    for (const s of mine) removeSchedule(s.id);
    return mine.length ? "The loop is stopped" : "There is no loop in this chat";
  }
  const w = parseWhen(text) ?? { when: { every: 10 * 60_000 }, rest: text };
  if (!w.rest) return "Usage: /loop 10m <what to do each time>. /loop stop ends it.";
  addSchedule({ prompt: w.rest, when: w.when, chat });
  return `Sent here ${describeWhen(w.when)} while Gear is open. /loop stop ends it.`;
}

export async function newSchedule(typed?: string): Promise<void> {
  const text = typed || (await inputBox({ title: "New scheduled prompt", placeholder: EXAMPLES, prompt: "When, then what. Each run is a chat of its own; it waits for you if it needs an approval." }));
  if (!text?.trim()) return;
  const w = parseWhen(text);
  if (!w?.rest) return void toast.error("Say when, then what", { description: EXAMPLES });
  const root = useChatStore.getState().live.getWorkspaceRoot() ?? undefined;
  const where = root
    ? await quickPick(
        [
          { label: "In the project itself", description: "good for reading, checking and reporting", value: "here" },
          { label: "In a copy of the project", description: "good for work you want to look at before it lands", value: "copy" },
        ],
        { title: "Where should it work?" },
      )
    : "here";
  if (!where) return;
  const s = addSchedule({ prompt: w.rest, when: w.when, root, copy: where === "copy" });
  toast.success(`Scheduled ${describeWhen(w.when)}`, { description: `Next: ${new Date(s.next).toLocaleString()}. It runs while Gear is open.` });
}

export async function showSchedules(): Promise<void> {
  const row = (s: Schedule) => ({ label: s.prompt.split("\n")[0], description: `${s.max === 1 ? "once" : describeWhen(s.when)}${s.on ? "" : " · paused"}`, detail: `${s.chat ? "in one chat" : (s.root ?? "")} · next ${new Date(s.next).toLocaleString()} · ran ${s.runs}×`, value: s.id });
  const pick = await quickPick([{ label: "New scheduled prompt…", description: "every so often, or at a set time", value: "new" }, ...useSchedules.getState().list.map(row)], { title: "Scheduled prompts", placeholder: "They run while Gear is open" });
  if (pick === "new") return newSchedule();
  const s = useSchedules.getState().list.find((x) => x.id === pick);
  if (!s) return;
  const act = await quickPick(
    [
      { label: "Run now", value: "run" },
      { label: s.on ? "Pause" : "Go on", value: "pause" },
      { label: "Change the prompt", value: "edit" },
      { label: "Delete", value: "delete" },
    ],
    { title: s.prompt.split("\n")[0], placeholder: describeWhen(s.when) },
  );
  if (act === "run") return runSchedule(s);
  if (act === "pause") return patchSchedule(s.id, { on: !s.on });
  if (act === "delete") return removeSchedule(s.id);
  if (act === "edit") {
    const prompt = await inputBox({ title: "Prompt", value: s.prompt });
    if (prompt?.trim()) patchSchedule(s.id, { prompt: prompt.trim() });
  }
}
