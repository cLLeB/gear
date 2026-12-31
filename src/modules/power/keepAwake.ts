// Keeps the computer awake while an AI works, or until the user says otherwise.

import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { create } from "zustand";
import { useAgentStore } from "@/modules/agents/store/agentStore";
import { useAcpStore } from "@/modules/ai/acp/store";
import { useRuns } from "@/modules/ai/store/runsStore";
import { getFeature } from "@/modules/settings/useFeature";

/** Switched on by hand, until switched off or Gear closes. */
export const useKeepAwake = create<{ byHand: boolean }>(() => ({ byHand: false }));

/** Between two steps nothing may be running for a moment. */
const LINGER_MS = 15_000;

/** Who is working: an agent that waits for the user doesn't count. */
export function whoWorks(): string | null {
  if (Object.values(useRuns.getState().runs).some((r) => r.state === "working")) return "Gear's AI is working";
  const acp = useAcpStore.getState();
  if (acp.engine !== "gear" && acp.status === "working" && !acp.permissions.length) return "An AI agent is working";
  if (acp.others.some((o) => o.state === "working")) return "An AI agent is working";
  if (Object.values(useAgentStore.getState().sessions).some((s) => s.status === "working")) return "An AI agent is working in a terminal";
  return null;
}

export function startKeepAwake(): () => void {
  let held = false;
  let release: ReturnType<typeof setTimeout> | undefined;
  const set = (why: string | null) => {
    held = why !== null;
    void invoke("keep_awake", { why }).catch((e) => console.warn("[keep awake]", e));
  };
  const check = () => {
    const why = useKeepAwake.getState().byHand ? "Kept awake by you" : getFeature("ai.keepAwake") ? whoWorks() : null;
    if (why) {
      clearTimeout(release);
      release = undefined;
      if (!held) set(why);
    } else if (held && !release) {
      release = setTimeout(() => {
        release = undefined;
        set(null);
      }, LINGER_MS);
    }
  };
  const offs = [useRuns.subscribe(check), useAcpStore.subscribe(check), useAgentStore.subscribe(check), useKeepAwake.subscribe(check)];
  check();
  return () => {
    for (const off of offs) off();
    clearTimeout(release);
    if (held) set(null);
  };
}

export const POWER_ACTIONS = [
  {
    id: "window.keepAwake",
    label: "Window: Keep the computer awake (on or off)",
    keywords: ["sleep", "caffeine", "caffeinate", "power", "idle", "battery"],
    run: () => {
      const byHand = !useKeepAwake.getState().byHand;
      useKeepAwake.setState({ byHand });
      if (byHand) toast.success("The computer stays awake", { description: "Until you run this again or close Gear. The screen may still turn off." });
      else toast.success("The computer may sleep again", { description: getFeature("ai.keepAwake") ? "It still stays awake while an AI works; Settings → Features turns that off." : undefined });
    },
  },
];
