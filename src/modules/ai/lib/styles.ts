// How the AI answers: brief, explaining as it goes, or teaching. The user's own
// styles are Markdown files in .gear/output-styles or .claude/output-styles.

import { create } from "zustand";
import { quickPick } from "@/modules/quick-pick";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { native } from "./native";
import { loadLibrary, useLibrary } from "../custom/library";
import { useChatStore } from "../store/chatStore";

export interface AnswerStyle {
  name: string;
  description: string;
  prompt: string;
  path?: string;
}

export const BUILT_IN: readonly AnswerStyle[] = [
  { name: "Brief", description: "The answer and nothing else", prompt: "Answer in as few words as carry the answer: a sentence, a value, a command. No introductions, explanations or summaries unless asked. After a change, one line saying what changed." },
  { name: "Explaining", description: "Says why, and what is worth knowing about this code", prompt: "While you work, explain the choices that matter: why this way and not the obvious other one, which pattern of this code base you follow, what would break otherwise. Two or three sentences at the point where the choice is made, about this project rather than general lessons. The work itself is done as always." },
  { name: "Teaching", description: "Leaves small, instructive parts for you to write", prompt: "The user wants to learn by doing. Do the routine parts yourself. Where a piece of 2 to 10 lines holds a real decision (an algorithm, an error-handling strategy, the shape of data), prepare everything around it, leave a TODO(you) comment there, and ask the user to write it: say what it has to do, what to weigh, and where it goes, without giving the solution. Wait for them, then look at what they wrote and discuss it. Ask for one such piece at a time." },
];

const KEY = "gear.ai.answerStyle";
const saved = () => {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
};
export const useAnswerStyle = create<{ name: string }>(() => ({ name: saved() }));
function setStyle(name: string): void {
  try {
    if (name) localStorage.setItem(KEY, name);
    else localStorage.removeItem(KEY);
  } catch {
    /* this session only */
  }
  useAnswerStyle.setState({ name });
}

/** The user's own win over the built-in ones of the same name. */
export const allStyles = (own: readonly AnswerStyle[]): AnswerStyle[] => [...BUILT_IN.filter((b) => !own.some((o) => o.name.toLowerCase() === b.name.toLowerCase())), ...own];

export function stylePrompt(own: readonly AnswerStyle[], name = useAnswerStyle.getState().name): string {
  const s = name ? allStyles(own).find((x) => x.name === name) : undefined;
  return s ? `\n\n## HOW TO ANSWER — ${s.name}\nThe user chose this style; where it differs from the output rules above, it goes first.\n${s.prompt}` : "";
}

const NEW = `---
name: My style
description: What it is for
---

Say here how the AI should answer: how long, in what tone, what to include and what to leave out.
`;

export async function chooseStyle(wanted = ""): Promise<void> {
  const root = useChatStore.getState().live.getWorkspaceRoot();
  const own = (await loadLibrary(root, true).catch(() => useLibrary.getState())).styles;
  const styles = allStyles(own);
  const now = useAnswerStyle.getState().name;
  if (wanted) {
    const hit = /^(default|off|normal)$/i.test(wanted) ? { name: "" } : styles.find((s) => s.name.toLowerCase().startsWith(wanted.toLowerCase()));
    if (!hit) return void toast.info(`There is no style "${wanted}"`);
    setStyle(hit.name);
    return void toast.success(hit.name ? `Answers: ${hit.name}` : "Answers as usual");
  }
  const mark = (name: string) => (name === now ? "in use" : undefined);
  const pick = await quickPick<string>(
    [
      { label: "Default", description: mark("") ?? "Short and to the point", value: "=" },
      ...styles.map((s) => ({ label: s.name, description: [mark(s.name), s.description].filter(Boolean).join(" · "), value: `=${s.name}`, group: s.path ? "Your own" : undefined })),
      { label: "Write your own…", description: root ? ".gear/output-styles in this project" : "open a folder first", value: "new" },
    ],
    { title: "How the AI answers", placeholder: "Pick a style" },
  );
  if (!pick) return;
  if (pick !== "new") {
    setStyle(pick.slice(1));
    return void toast.success(pick.length > 1 ? `Answers: ${pick.slice(1)}` : "Answers as usual", { description: "From the next message on" });
  }
  if (!root) return;
  const dir = `${root.replace(/[\\/]+$/, "")}/.gear/output-styles`;
  await native.createDir(dir).catch(() => {});
  const file = `${dir}/my-style.md`;
  const there = await native.readFile(file).then((r) => r.kind === "text", () => false);
  if (!there) await native.writeFile(file, NEW);
  app().openFile(file);
}
