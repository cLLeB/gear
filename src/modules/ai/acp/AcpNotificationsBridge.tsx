// Tell the user when Claude Code / Codex / Gemini CLI needs them or is done,
// the way Gear's own agent does: a system notification when the window isn't
// in front, a toast when the panel is hidden.

import { useEffect, useRef } from "react";
import { routeAgentNotification } from "@/modules/agents/lib/route";
import { useWindowFocus } from "@/modules/agents/lib/useWindowFocus";
import { useAgentStore } from "@/modules/agents/store/agentStore";
import { useChatStore } from "../store/chatStore";
import { engineLabel } from "./EngineSwitcher";
import { lastAgentText } from "./protocol";
import { onOtherChat, useAcpStore } from "./store";

/** The first line of the agent's last message, short enough for a notification. */
export function finishedBody(text: string): string {
  const line = text.split("\n").map((l) => l.replace(/[*_`#>]/g, "").trim()).find(Boolean) ?? "";
  return line.length > 120 ? `${line.slice(0, 119)}…` : line || "Your task is ready";
}

export function AcpNotificationsBridge() {
  const engine = useAcpStore((s) => s.engine);
  const status = useAcpStore((s) => s.status);
  // Waiting on an approval, or on an answer to its question.
  const waiting = useAcpStore((s) => s.permissions.length > 0 || s.questions.length > 0);
  const shownChats = useAcpStore((s) => s.shownChats);
  const visible = useChatStore((s) => s.panelOpen || s.mini.open);
  const focused = useWindowFocus();
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const prevStatus = useRef(status);
  const prevWaiting = useRef(waiting);
  const prevShown = useRef(shownChats);

  useEffect(() => {
    if (engine === "gear") return;
    const name = engineLabel(engine);
    const live = waiting ? "waiting" : status === "working" || status === "starting" ? "working" : null;
    useAgentStore.getState().setLocalAgent(live ? { agent: name, status: live } : null);

    const fire = (kind: "attention" | "finished" | "error", title: string, body?: string) =>
      routeAgentNotification({
        source: "local",
        agent: name,
        kind,
        title,
        body,
        focused: focusedRef.current,
        visible: visibleRef.current,
        allowToast: true,
        onActivate: () => {
          useChatStore.getState().openMini();
          useChatStore.getState().openPanel();
        },
      });

    const wasStatus = prevStatus.current;
    const wasWaiting = prevWaiting.current;
    prevStatus.current = status;
    prevWaiting.current = waiting;
    // Another chat came on screen: the one left keeps working, and this one is already as it is.
    const switched = prevShown.current !== shownChats;
    prevShown.current = shownChats;
    if (switched) return;

    if (waiting && !wasWaiting) {
      const { permissions, questions } = useAcpStore.getState();
      const title = permissions[0]?.request.toolCall.title;
      if (permissions.length) fire("attention", `${name} needs your approval`, title ?? "Allow a tool to continue");
      else fire("attention", `${name} has a question for you`, questions[0]?.request.message?.trim() ? finishedBody(questions[0].request.message) : "Answer it so it can go on");
    } else if (status === "error" && wasStatus !== "error") {
      fire("error", `${name} stopped with an error`, useAcpStore.getState().error ?? undefined);
    } else if (status === "idle" && wasStatus === "working") {
      fire("finished", `${name} finished`, finishedBody(lastAgentText(useAcpStore.getState().items)));
    }
  }, [engine, status, waiting, shownChats]);

  // Chats left working on their own aren't on screen: always worth telling.
  useEffect(
    () =>
      onOtherChat((e) => {
        const name = engineLabel(e.engine);
        const title = e.kind === "attention" ? `${name} needs you in “${e.title}”` : e.kind === "error" ? `${name} stopped with an error in “${e.title}”` : `${name} finished “${e.title}”`;
        routeAgentNotification({
          source: "local",
          agent: name,
          kind: e.kind,
          title,
          body: e.kind === "error" ? e.text || undefined : finishedBody(e.text),
          focused: focusedRef.current,
          visible: false,
          allowToast: true,
          onActivate: () => {
            useChatStore.getState().openMini();
            useChatStore.getState().openPanel();
            void useAcpStore.getState().openSaved(e.id);
          },
        });
      }),
    [],
  );

  return null;
}
