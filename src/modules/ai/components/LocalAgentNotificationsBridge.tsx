import { routeAgentNotification } from "@/modules/agents/lib/route";
import { useWindowFocus } from "@/modules/agents/lib/useWindowFocus";
import { useAgentStore } from "@/modules/agents/store/agentStore";
import type { AgentStatus } from "@/modules/agents/lib/types";
import { useEffect, useRef } from "react";
import { runHooks } from "../lib/hooks";
import { sessionRoot } from "../lib/sessionPlace";
import { useAskStore } from "../store/askStore";
import { useChatStore } from "../store/chatStore";

const AGENT = "Gear";

type RunStatus =
  | "idle"
  | "thinking"
  | "streaming"
  | "awaiting-approval"
  | "error";

function isBusy(s: RunStatus): boolean {
  return s === "thinking" || s === "streaming" || s === "awaiting-approval";
}

function liveStatus(s: RunStatus): AgentStatus | null {
  if (s === "awaiting-approval") return "waiting";
  if (s === "thinking" || s === "streaming") return "working";
  return null;
}

export function LocalAgentNotificationsBridge() {
  const status = useChatStore((s) => s.agentMeta.status) as RunStatus;
  const error = useChatStore((s) => s.agentMeta.error);
  const visible = useChatStore((s) => s.panelOpen || s.mini.open);
  const focused = useWindowFocus();

  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const prev = useRef<RunStatus>(status);

  useEffect(() => {
    useAgentStore.getState().setLocalAgent(
      liveStatus(status) ? { agent: AGENT, status: liveStatus(status)! } : null,
    );

    const was = prev.current;
    prev.current = status;
    if (was === status) return;

    const fire = (
      kind: "attention" | "finished" | "error",
      title: string,
      body?: string,
    ) => {
      const { activeSessionId } = useChatStore.getState();
      void runHooks("Notification", [kind], { message: body ?? title, title, notification_type: kind === "attention" ? "permission_prompt" : "idle_prompt" }, { root: sessionRoot(activeSessionId), sessionId: activeSessionId });
      routeAgentNotification({
        source: "local",
        agent: AGENT,
        kind,
        title,
        body,
        focused: focusedRef.current,
        visible: visibleRef.current,
        allowToast: true,
        onActivate: () => useChatStore.getState().openPanel(),
      });
    };

    if (status === "awaiting-approval") {
      if (useAskStore.getState().pending.length) fire("attention", "Gear has a question", "Answer it to continue");
      else fire("attention", "Gear needs your approval", "Approve a tool to continue");
    } else if (status === "error") {
      fire("error", "Gear run failed", error ?? undefined);
    } else if (status === "idle" && isBusy(was)) {
      fire("finished", "Gear finished", "Your task is ready");
    }
  }, [status, error]);

  return null;
}
