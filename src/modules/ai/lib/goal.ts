// "Keep going until …": after each turn a separate, cheap check of the work
// decides whether the goal is reached. If not, the AI hears what is missing
// and goes on, until it is, it's stuck, or it has had enough tries.

import type { UIMessage } from "@ai-sdk/react";
import { create } from "zustand";
import { useAcpStore } from "../acp/store";
import { getOrCreateChat } from "../store/chatStore";
import { turnsOfItems } from "../library/chats";
import { generateOneShot } from "./oneShot";
import { sendOnIn } from "./sessionPlace";
import { overLimit } from "./usage";

export const MAX_ROUNDS = 25;
const WORK_CHARS = 24_000;
/** The key of the goal for Claude Code, Codex and Gemini, which show one chat at a time. */
export const AGENT_GOAL = "agent";

export interface Goal {
  text: string;
  round: number;
  state: "working" | "checking" | "met" | "stuck" | "stopped";
  note?: string;
  /** The last check gave no usable answer. */
  unclear?: boolean;
}

export const useGoals = create<{ goals: Record<string, Goal> }>(() => ({ goals: {} }));
const put = (id: string, g: Goal | null) =>
  useGoals.setState((s) => {
    const goals = { ...s.goals };
    if (g) goals[id] = g;
    else delete goals[id];
    return { goals };
  });

export const setGoal = (id: string, text: string) => put(id, { text, round: 0, state: "working" });
export const dropGoal = (id: string) => put(id, null);
/** The user pressed stop: the goal waits until they send it on. */
export function pauseGoal(id: string): void {
  const g = useGoals.getState().goals[id];
  if (g && (g.state === "working" || g.state === "checking")) put(id, { ...g, state: "stopped", note: "You stopped it" });
}

const clip = (v: unknown, n: number) => {
  const s = typeof v === "string" ? v : (JSON.stringify(v) ?? "");
  return s.length > n ? `${s.slice(0, n / 2)} … ${s.slice(-n / 2)}` : s;
};

/** The latest work as text: what was said, what was run and what came out. */
export function recentWork(messages: readonly UIMessage[], limit = WORK_CHARS): string {
  const lines: string[] = [];
  for (const m of messages)
    for (const p of m.parts) {
      if (p.type === "text") lines.push(`${m.role === "user" ? "TASK" : "AI"}: ${clip(p.text, 3000)}`);
      else if (p.type.startsWith("tool-") || p.type === "dynamic-tool") {
        const t = p as unknown as { type: string; toolName?: string; input?: unknown; output?: unknown; errorText?: string };
        lines.push(`TOOL ${t.toolName ?? t.type.slice(5)} ${clip(t.input ?? {}, 400)}\n=> ${clip(t.errorText ?? t.output ?? "(no result)", 1200)}`);
      }
    }
  const all = lines.join("\n");
  return all.length > limit ? `[…earlier left out]\n${all.slice(-limit)}` : all;
}

const SYSTEM = `You check whether an AI coding agent has reached a goal. You see the latest part of its work: what it said, the tools it used and their results.
Judge by the evidence in tool results, not by what the agent claims. A goal about tests, builds or behavior is only met when a result shows it. If the last evidence is older than later changes to the code, it is not met.
"stuck" is for when only the user can help (a decision, a password, a missing permission) or the agent has tried the same thing several times without progress.
Answer with JSON only: {"met": boolean, "stuck": boolean, "why": "one or two sentences: what shows it, or exactly what is still missing"}`;

export function readJudgement(text: string): { met: boolean; stuck: boolean; why: string } | null {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as { met?: unknown; stuck?: unknown; why?: unknown };
    return typeof j.met === "boolean" ? { met: j.met, stuck: j.stuck === true, why: typeof j.why === "string" ? j.why : "" } : null;
  } catch {
    return null;
  }
}

/** Checks the goal of a chat after a turn; true when the AI was sent on. */
export async function checkGoal(id: string, _root: string | null = null): Promise<boolean> {
  const g = useGoals.getState().goals[id];
  if (g?.state !== "working") return false;
  put(id, { ...g, state: "checking" });
  const work = id === AGENT_GOAL ? turnsOfItems(useAcpStore.getState().items).map((t) => `${t.who === "you" ? "TASK" : "AI"}: ${t.text}`).join("\n").slice(-WORK_CHARS) : recentWork(getOrCreateChat(id, true).messages);
  let j: ReturnType<typeof readJudgement>;
  try {
    j = readJudgement(await generateOneShot({ system: SYSTEM, prompt: `<goal>\n${g.text}\n</goal>\n\n<work>\n${work}\n</work>`, maxOutputTokens: 1000, temperature: 0 }));
  } catch (e) {
    put(id, { ...g, state: "stuck", note: `The check failed: ${e instanceof Error ? e.message : String(e)}` });
    return false;
  }
  // Cleared, changed or stopped meanwhile.
  if (useGoals.getState().goals[id]?.state !== "checking" || useGoals.getState().goals[id]?.text !== g.text) return false;
  const round = g.round + 1;
  if (j?.met) put(id, { ...g, round, state: "met", note: j.why });
  else if (j?.stuck) put(id, { ...g, round, state: "stuck", note: j.why });
  // Without a judge, it would only run up the bill.
  else if (!j && g.unclear) put(id, { ...g, round, state: "stuck", note: "The model that checks the goal gives no clear answer. Look for yourself, or go on with another model." });
  else if (round >= MAX_ROUNDS) put(id, { ...g, round, state: "stuck", note: `Not reached after ${round} rounds. ${j?.why ?? ""}` });
  else if (overLimit()) put(id, { ...g, round, state: "stuck", note: "Your monthly limit is reached" });
  else {
    const why = j?.why || "It isn't shown yet that the goal is reached.";
    put(id, { ...g, round, state: "working", note: why, unclear: !j });
    const text = `<note>The goal isn't reached yet. Goal: ${g.text}</note>\n\n${why}\n\nGo on until it is, and show the evidence.`;
    if (id === AGENT_GOAL) await useAcpStore.getState().send(text);
    else await sendOnIn(id, text);
    return true;
  }
  return false;
}

/** From the strip: another go after it stopped. */
export function resumeGoal(id: string): void {
  const g = useGoals.getState().goals[id];
  if (!g) return;
  put(id, { ...g, round: 0, state: "working" });
  const text = `Go on until this is reached: ${g.text}`;
  if (id === AGENT_GOAL) void useAcpStore.getState().send(text);
  else void sendOnIn(id, text);
}

export const goalPrompt = (text: string) => `<snippet name="goal">\nWork on this until it is reached, without stopping to check in. After each turn it is checked against your tool results, so show the evidence (run the tests, the build, whatever proves it).\n</snippet>\n\n${text}`;
