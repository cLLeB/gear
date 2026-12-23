// Approvals that helper agents ask for while the main agent waits for them.
// Their calls aren't messages of the chat, so they wait here for the answer.

import { create } from "zustand";

export interface HelperApproval {
  id: string;
  sessionId: string | null;
  /** The helper that asks. */
  by: string;
  tool: string;
  input: Record<string, unknown>;
  resolve: (ok: boolean) => void;
}

export const useApprovalStore = create<{ pending: HelperApproval[] }>(() => ({ pending: [] }));

/** Resolves with the user's answer; false when the run is stopped. */
export function askApproval(a: Omit<HelperApproval, "resolve">, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      signal?.removeEventListener("abort", stop);
      useApprovalStore.setState((s) => ({ pending: s.pending.filter((p) => p.id !== a.id) }));
      resolve(ok);
    };
    const stop = () => done(false);
    if (signal?.aborted) return resolve(false);
    signal?.addEventListener("abort", stop, { once: true });
    useApprovalStore.setState((s) => ({ pending: [...s.pending, { ...a, resolve: done }] }));
  });
}

export const answerApproval = (id: string, ok: boolean) => useApprovalStore.getState().pending.find((p) => p.id === id)?.resolve(ok);
