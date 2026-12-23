// Shows the file the AI is reading or changing, as it goes. Never while the
// user's keyboard is in an editor or a terminal: then they are at work there.

import { create } from "zustand";
import { app } from "@/app/appBridge";
import { native } from "./native";

const KEY = "gear.ai.follow";
const saved = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};

export const useFollow = create<{ on: boolean; set: (on: boolean) => void }>((set) => ({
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

const EDITS = new Set(["edit", "multi_edit", "write_file", "edit_notebook"]);
const READS = new Set(["read_file", "read_notebook", "code_lookup"]);

/** What a finished tool call was about; `find` is text to look for when the line isn't known. */
export function placeOf(name: string, input: Record<string, unknown>, result: unknown): { path: string; line?: number; find?: string } | null {
  if (!EDITS.has(name) && !READS.has(name)) return null;
  const r = (result && typeof result === "object" ? result : {}) as Record<string, unknown>;
  // An edit waiting in plan mode isn't in the file yet.
  if (r.error || r.queued_for_plan_review) return null;
  const path = typeof input.path === "string" ? input.path : null;
  if (!path) return null;
  if (name === "read_file") return { path, line: typeof input.offset === "number" && input.offset > 0 ? input.offset : 1 };
  if (READS.has(name)) return { path, line: typeof input.line === "number" ? input.line : 1 };
  const first = Array.isArray(input.edits) ? (input.edits[0] as Record<string, unknown> | undefined) : input;
  return { path, find: String(first?.new_string ?? "") || undefined };
}

/** 1-based line where `text` starts, by its first line that says something. */
export function lineOf(content: string, text: string): number {
  const lf = content.replace(/\r\n/g, "\n");
  const want = text.replace(/\r\n/g, "\n");
  let at = lf.indexOf(want);
  if (at < 0) at = lf.indexOf(want.split("\n").find((l) => l.trim().length > 3) ?? "\0");
  return at < 0 ? 1 : lf.slice(0, at).split("\n").length;
}

const userIsElsewhere = () => !!document.activeElement?.closest(".cm-editor,.xterm");

let last = "";
export function showPlace(path: string, line?: number): void {
  const key = `${path}:${line}`;
  if (key === last || userIsElsewhere()) return;
  last = key;
  app().showFile(path, line ?? 1);
}

export async function followCall(name: string, input: Record<string, unknown>, result: unknown, resolve: (p: string) => string | null): Promise<void> {
  if (!useFollow.getState().on) return;
  const place = placeOf(name, input, result);
  const path = place && resolve(place.path);
  if (!path) return;
  let line = place.line;
  if (place.find) {
    const r = await native.readFile(path).catch(() => null);
    if (r?.kind === "text") line = lineOf(r.content, place.find);
  }
  showPlace(path, line);
}
