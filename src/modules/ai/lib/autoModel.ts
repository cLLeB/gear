// "Auto" in the model menu: a chat of simple questions goes to the provider's
// quick, cheap model; from the first message that asks for work on, it is the
// model the user picked. Never back again, so the provider's cache keeps working.

import type { UIMessage } from "@ai-sdk/react";
import { create } from "zustand";
import type { ModelId } from "../config";
import { smallModelFor } from "./smallModel";

const KEY = "gear.ai.autoModel";
const saved = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
export const useAutoModel = create<{ on: boolean; set: (on: boolean) => void }>((set) => ({
  on: saved(),
  set: (on) => {
    try {
      localStorage.setItem(KEY, on ? "1" : "0");
    } catch {
      /* this session only */
    }
    set({ on });
  },
}));

const WORK = /\b(fix|implement|refactor|build|add|create|write|rewrite|debug|migrate|test|tests|optimi[sz]e|design|plan|review|change|update|remove|delete|replace|convert|port|upgrade|install|deploy|generate|make|clean|rename|move|investigate|analy[sz]e|architect\w*|why)\b/i;

/** A short question that needs no work on the project. */
export function isSimple(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && t.length <= 280 && t.split("\n").length <= 3 && !t.includes("```") && !WORK.test(t);
}

const typed = (m: UIMessage) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n").replace(/<note>[\s\S]*?<\/note>/g, "");

export function autoModelFor(selected: ModelId, messages: readonly UIMessage[]): ModelId {
  const mine = messages.filter((m) => m.role === "user");
  const simple = mine.length > 0 && mine.length <= 8 && mine.every((m) => m.parts.every((p) => p.type === "text") && !/<(file|selection|snippet|Gear-command)\b/.test(typed(m)) && isSimple(typed(m)));
  return simple ? smallModelFor(selected).id : selected;
}
