// Questions the agent asks mid-task (the ask_user tool). The tool call waits
// here until the user answers, skips, or stops the run.

import { create } from "zustand";

export interface AskOption {
  label: string;
  description?: string;
}
export interface AskQuestion {
  question: string;
  options: AskOption[];
  /** Several options may be picked. */
  multiple?: boolean;
}
export type AskAnswers = Record<string, string>;

interface Pending {
  id: string;
  sessionId: string | null;
  resolve: (a: AskAnswers | null) => void;
}

export const useAskStore = create<{ pending: Pending[] }>(() => ({ pending: [] }));

const drop = (id: string) => useAskStore.setState((s) => ({ pending: s.pending.filter((p) => p.id !== id) }));

/** Resolves with the answers by question, or null when the user skips. Rejects if the run is stopped. */
export function askUser(id: string, sessionId: string | null, signal?: AbortSignal): Promise<AskAnswers | null> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      drop(id);
      reject(new DOMException("Stopped", "AbortError"));
    };
    if (signal?.aborted) return stop();
    signal?.addEventListener("abort", stop, { once: true });
    const done = (a: AskAnswers | null) => {
      signal?.removeEventListener("abort", stop);
      drop(id);
      resolve(a);
    };
    useAskStore.setState((s) => ({ pending: [...s.pending, { id, sessionId, resolve: done }] }));
  });
}

/** Whether there was a question to answer (there isn't one after a restart). */
export function answerAsk(id: string, answers: AskAnswers | null): boolean {
  const p = useAskStore.getState().pending.find((x) => x.id === id);
  p?.resolve(answers);
  return !!p;
}
