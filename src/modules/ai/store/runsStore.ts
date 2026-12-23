// What each chat with Gear's agent is doing, also those not in front.

import { create } from "zustand";

export type RunState = "working" | "waiting" | "done" | "failed" | "idle";
export interface Run {
  state: RunState;
  step?: string | null;
  error?: string;
  since: number;
}

/** `done` and `failed` stay until the chat is looked at. */
export const useRuns = create<{ runs: Record<string, Run>; live: string[] }>(() => ({ runs: {}, live: [] }));

export function setRun(id: string, next: Omit<Run, "since">): void {
  const old = useRuns.getState().runs[id];
  if (old && old.state === next.state && old.step === next.step && old.error === next.error) return;
  useRuns.setState((s) => ({ runs: { ...s.runs, [id]: { ...next, since: old?.state === next.state ? old.since : Date.now() } } }));
}

export function seen(id: string): void {
  const s = useRuns.getState().runs[id]?.state;
  if (s === "done" || s === "failed") setRun(id, { state: "idle" });
}

export const isBusyRun = (id: string) => ["working", "waiting"].includes(useRuns.getState().runs[id]?.state ?? "idle");
