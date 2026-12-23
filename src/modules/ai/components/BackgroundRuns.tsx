// Keeps chats that aren't on screen going: saves them, sends what was queued,
// and tells the user when one is done or needs an answer.

import { useChat, type UIMessage } from "@ai-sdk/react";
import { useEffect, useRef } from "react";
import { routeAgentNotification } from "@/modules/agents/lib/route";
import { useWindowFocus } from "@/modules/agents/lib/useWindowFocus";
import { turnFor } from "../lib/startRun";
import { afterTurn } from "../lib/turnEnd";
import { useApprovalStore } from "../store/approvalStore";
import { useAskStore } from "../store/askStore";
import { flushPersist, getOrCreateChat, useChatStore } from "../store/chatStore";
import { takeQueued, useQueueStore } from "../store/queueStore";
import { type RunState, setRun, useRuns } from "../store/runsStore";

export function waitingFor(messages: readonly UIMessage[]): number {
  let n = 0;
  for (const m of messages) if (m.role === "assistant") for (const p of m.parts) if ((p as { state?: string }).state === "approval-requested") n++;
  return n;
}

export function BackgroundRuns() {
  const live = useRuns((s) => s.live);
  const active = useChatStore((s) => s.activeSessionId);
  return live.filter((id) => id !== active).map((id) => <BackgroundRun key={id} id={id} />);
}

const numberOf = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) | 0, 7);

function BackgroundRun({ id }: { id: string }) {
  const chat = getOrCreateChat(id, true);
  const { status, messages, error } = useChat<UIMessage>({ chat });
  const asking = useAskStore((s) => s.pending.filter((p) => p.sessionId === id).length);
  const helpers = useApprovalStore((s) => s.pending.filter((p) => p.sessionId === id).length);
  const queued = useQueueStore((s) => s.queued);
  const focused = useWindowFocus();
  const waiting = waitingFor(messages) + asking + helpers;
  const busy = status === "submitted" || status === "streaming";
  const was = useRef<RunState | null>(null);

  useEffect(() => {
    if (busy) useChatStore.getState().persistMessages(id, messages);
  }, [busy, id, messages]);
  useEffect(() => {
    if (busy) return;
    if (messages.length) useChatStore.getState().persistMessages(id, messages);
    flushPersist(id);
    // Saved once more when it stops, not for every later render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, id]);

  useEffect(() => {
    if (status !== "ready" || waiting > 0) return;
    const last = messages[messages.length - 1];
    if (last?.parts.some((p) => (p as { state?: string }).state === "approval-responded")) return;
    const next = takeQueued(id);
    if (next) void chat.sendMessage({ role: "user", parts: next.parts, metadata: { checkpoint: turnFor(id), steering: true } } as Parameters<typeof chat.sendMessage>[0]);
  }, [status, waiting, queued, id, chat, messages]);

  useEffect(() => {
    const now: RunState = waiting > 0 ? "waiting" : busy ? "working" : status === "error" ? "failed" : "idle";
    const before = was.current;
    was.current = now;
    const tell = (kind: "attention" | "finished" | "error", title: string) => {
      const chatTitle = useChatStore.getState().sessions.find((s) => s.id === id)?.title ?? "Agent";
      routeAgentNotification({ source: "local", agent: "Gear", kind, title, body: chatTitle, focused, visible: false, allowToast: true, leafId: numberOf(id), onActivate: () => showRun(id) });
    };
    if (now === "waiting") {
      setRun(id, { state: "waiting" });
      if (before !== "waiting") tell("attention", asking ? "An agent has a question" : "An agent needs your approval");
      return;
    }
    if (now === "working") return setRun(id, { state: "working", step: useRuns.getState().runs[id]?.step });
    const worked = before === "working" || before === "waiting" || useRuns.getState().runs[id]?.state === "working";
    if (!worked) return;
    if (now === "failed") {
      setRun(id, { state: "failed", error: error?.message });
      return tell("error", "An agent stopped with an error");
    }
    // Approving or queueing starts it again right away; only then is it over.
    const t = setTimeout(async () => {
      if (await afterTurn(id)) return;
      setRun(id, { state: "done" });
      tell("finished", "An agent is done");
    }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, waiting, id]);

  return null;
}

export function showRun(id: string): void {
  const s = useChatStore.getState();
  s.switchSession(id);
  s.openMini();
}
