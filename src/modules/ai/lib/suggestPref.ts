// Whether the empty message box offers what the user may say next, and the
// offer for a Gear chat. Claude Code's own prediction lives in its store.

import { create } from "zustand";

const KEY = "gear.ai.suggestReplies";
const wanted = () => {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
};
export const useSuggestion = create<{ on: boolean; chat: string | null; text: string }>(() => ({ on: wanted(), chat: null, text: "" }));
export function setSuggestions(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* this session only */
  }
  useSuggestion.setState({ on, text: "" });
}
export const dropSuggestion = () => useSuggestion.getState().text && useSuggestion.setState({ text: "" });
