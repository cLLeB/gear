// "Check after edits": when an AI - Gear's own, Claude Code, Codex or Gemini -
// finishes a turn that changed files, run the command the user chose for this
// project. If it fails, hand the output back so the AI fixes it, a few times
// at most.

import { create } from "zustand";
import { app } from "@/app/appBridge";
import { useAcpStore } from "../acp/store";
import { useAskStore } from "../store/askStore";
import { getOrCreateChat, useChatStore } from "../store/chatStore";
import { hasQueued } from "../store/queueStore";
import { currentTurn, filesInTurn, startTurn } from "./checkpoints";
import { checkOutput } from "./checkCommands";
import { runHooks } from "./hooks";
import { native } from "./native";
import { isInside, normalize } from "./permissions";

const KEY = "gear.ai.checks";
export const MAX_ATTEMPTS = 3;
const TIMEOUT_SECS = 300;
const MAX_HOOK_ROUNDS = 5;

/** workspace root → command */
type Commands = Record<string, string>;

export type CheckStatus =
  | { state: "idle" }
  | { state: "running"; command: string; attempt: number }
  | { state: "passed"; command: string }
  | { state: "failed"; command: string; output: string; gaveUp: boolean };

function load(): Commands {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" ? (v as Commands) : {};
  } catch {
    return {};
  }
}

export const useAutoCheck = create<{ commands: Commands; status: CheckStatus }>(() => ({ commands: load(), status: { state: "idle" } }));

export const checkFor = (root: string | null, commands = useAutoCheck.getState().commands): string | null => (root ? (commands[normalize(root)] ?? null) : null);

export function setCheck(root: string, command: string | null): void {
  const commands = { ...useAutoCheck.getState().commands };
  if (command?.trim()) commands[normalize(root)] = command.trim();
  else delete commands[normalize(root)];
  useAutoCheck.setState({ commands, status: { state: "idle" } });
  try {
    localStorage.setItem(KEY, JSON.stringify(commands));
  } catch {
    /* this session only */
  }
}

let attempts = 0;
/** The turn last checked, so one turn is checked once. */
let checked = 0;
/** Turns this file started itself; any other turn is the user's. */
const ours = new Set<number>();
let run = 0;
let stopped = false;

/** The user stopped the AI: leave things as they are. */
export function noteStopped(): void {
  stopped = true;
  run++;
}

export function dismissCheck(): void {
  run++;
  useAutoCheck.setState({ status: { state: "idle" } });
}

export const failureMessage = (command: string, output: string) => `<file name="output of ${command}" mediaType="text/plain">\n${output || "(no output)"}\n</file>\n\nYour changes were checked with \`${command}\` and it failed. Fix the cause (don't weaken the check). If it was already failing before your changes and isn't related to them, say so and stop.`;

const sendFailure = (command: string, output: string) => sendOn(failureMessage(command, output));

/** Hands the AI more to do, as part of the turn that just ended. */
export async function sendOn(text: string): Promise<void> {
  if (useAcpStore.getState().engine !== "gear") {
    const sent = useAcpStore.getState().send(text);
    ours.add(currentTurn());
    await sent;
    return;
  }
  const id = useChatStore.getState().activeSessionId;
  if (!id) return;
  const chat = getOrCreateChat(id);
  const checkpoint = startTurn();
  ours.add(checkpoint);
  await chat.sendMessage({ role: "user", parts: [{ type: "text", text }], metadata: { checkpoint } } as Parameters<typeof chat.sendMessage>[0]);
}

/** Runs after a turn; exported for the "try again" button and tests. */
export async function onTurnEnd(root = app().workspaceRoot()): Promise<void> {
  const turn = currentTurn();
  if (stopped) {
    stopped = false;
    checked = turn;
    return;
  }
  const command = checkFor(root);
  if (!root || !command || turn === checked) return;
  // Only when this turn changed something in the project.
  if (!filesInTurn(turn).some((f) => isInside(f, root))) return;
  checked = turn;
  if (!ours.has(turn)) attempts = 0;
  attempts++;
  const mine = ++run;
  useAutoCheck.setState({ status: { state: "running", command, attempt: attempts } });
  let ok = false;
  let output = "";
  try {
    const r = await native.runCommand(command, root, TIMEOUT_SECS);
    ok = r.exit_code === 0 && !r.timed_out;
    output = r.timed_out ? `${checkOutput(r.stdout, r.stderr)}\n(stopped after ${TIMEOUT_SECS} s)` : checkOutput(r.stdout, r.stderr);
  } catch (e) {
    output = e instanceof Error ? e.message : String(e);
  }
  // Dismissed, stopped, or the user moved on while it ran.
  if (mine !== run) return;
  if (currentTurn() !== turn) return useAutoCheck.setState({ status: { state: "idle" } });
  if (ok) {
    attempts = 0;
    useAutoCheck.setState({ status: { state: "passed", command } });
    return;
  }
  const gaveUp = attempts >= MAX_ATTEMPTS;
  useAutoCheck.setState({ status: { state: "failed", command, output, gaveUp } });
  if (!gaveUp) await sendFailure(command, output);
}

/** From the strip, after giving up: another round. */
export function keepTrying(): void {
  const s = useAutoCheck.getState().status;
  if (s.state !== "failed") return;
  attempts = 0;
  void sendFailure(s.command, s.output);
}

let hookRounds = 0;
/** Lets a Stop hook send the AI back to work; true when it did. */
async function stopHooks(): Promise<boolean> {
  const id = useChatStore.getState().activeSessionId;
  if (!id) return false;
  const root = app().workspaceRoot();
  if (!ours.has(currentTurn())) hookRounds = 0;
  const last = [...getOrCreateChat(id).messages].reverse().find((m) => m.role === "assistant");
  const text = last?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).pop() ?? "";
  const h = await runHooks("Stop", [], { stop_hook_active: hookRounds > 0, last_assistant_message: text }, { root, sessionId: id });
  // A hook that is never satisfied must not run up the bill.
  if (!h.block || h.halt || hookRounds >= MAX_HOOK_ROUNDS) return false;
  hookRounds++;
  await sendOn(`<note>A hook of the user's checked the work and asks for more:</note>\n\n${h.block}`);
  return true;
}

const settle = () => setTimeout(() => void maybe(), 500);
/** A queued message, a question or an approval means the turn isn't over. */
async function maybe(): Promise<void> {
  const acp = useAcpStore.getState();
  if (acp.engine !== "gear") {
    if (acp.status === "idle" && !acp.queued.length && !acp.permissions.length) await onTurnEnd();
    return;
  }
  const chat = useChatStore.getState();
  if (chat.agentMeta.status !== "idle" || hasQueued(chat.activeSessionId) || useAskStore.getState().pending.length) return;
  if (!stopped && (await stopHooks())) return;
  await onTurnEnd();
}

/** Watches both kinds of AI for the end of a turn. */
export function startAutoCheck(): () => void {
  const a = useChatStore.subscribe((s, p) => {
    if (s.agentMeta.status === "idle" && p.agentMeta.status !== "idle" && p.agentMeta.status !== "error") settle();
  });
  const b = useAcpStore.subscribe((s, p) => {
    if (s.status === "idle" && p.status === "working") settle();
  });
  return () => {
    a();
    b();
  };
}

export function resetAutoCheckForTests(): void {
  attempts = 0;
  checked = 0;
  ours.clear();
  stopped = false;
}
