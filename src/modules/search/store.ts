// The search view's state. It lives outside the panel, so switching to the
// explorer and back keeps the search, and other places can start one.

import { create } from "zustand";
import type { GrepResponse } from "@/modules/ai/lib/native";
import { getVisibleEditor } from "@/modules/editor/lib/activeEditor";
import type { SearchOptions } from "./query";

export interface UndoableReplace {
  label: string;
  run: () => Promise<string[]>;
}

export interface SearchState {
  opts: SearchOptions;
  include: string;
  exclude: string;
  replaceOpen: boolean;
  replace: string;
  preserveCase: boolean;
  result: GrepResponse | null;
  collapsed: ReadonlySet<string>;
  /** Results taken out of the list, so "Replace all" leaves them: "path" or "path:line". */
  dismissed: ReadonlySet<string>;
  undo: UndoableReplace | null;
}

export const useSearchStore = create<SearchState>(() => ({
  opts: { text: "", matchCase: false, wholeWord: false, regex: false },
  include: "",
  exclude: "",
  replaceOpen: false,
  replace: "",
  preserveCase: false,
  result: null,
  collapsed: new Set(),
  dismissed: new Set(),
  undo: null,
}));

export const OPEN_SEARCH_EVENT = "Gear:open-search";

/** Searches for the text selected in the editor, when it is a single line. */
export function seedFromSelection(): void {
  const ed = getVisibleEditor();
  // The editor keeps its selection after focus moves on; only a live one counts.
  if (!ed?.view.hasFocus) return;
  const { from, to } = ed.view.state.selection.main;
  const text = ed.view.state.sliceDoc(from, to);
  if (!text.trim() || text.includes("\n") || text.length > 200) return;
  useSearchStore.setState((s) => ({ opts: { ...s.opts, text, regex: false } }));
}

/** Shows the search view, with its replace box or a folder already filled in. */
export function openSearch(change: Partial<Pick<SearchState, "replaceOpen" | "include">> = {}): void {
  useSearchStore.setState(change);
  window.dispatchEvent(new CustomEvent(OPEN_SEARCH_EVENT));
}
