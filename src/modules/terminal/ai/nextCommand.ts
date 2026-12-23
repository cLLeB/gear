// After a command ends, a guess at the next one: shown in the empty command
// line and in the status bar, taken with → or a click, never run by itself.
// Off until the user turns it on, as every command then costs a small request.

import { create } from "zustand";
import { app } from "@/app/appBridge";
import { IS_MAC, IS_WINDOWS } from "@/lib/platform";
import { askSmall } from "@/modules/ai/lib/oneShot";
import { redactSensitive } from "@/modules/ai/lib/redact";
import { isLocalModel } from "@/modules/ai/lib/smallModel";
import { overLimit } from "@/modules/ai/lib/usage";
import { getModel, providerNeedsKey } from "@/modules/ai/config";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { getFeature } from "@/modules/settings/useFeature";
import { classifyCommand } from "../features/commandGuard";
import { type FinishedCommand, isLeafCommandRunning, writeToSession } from "../lib/useTerminalSession";
import { cleanSuggestedCommand } from "./suggestCommand";

export const useNextCommand = create<{ byLeaf: Record<number, string> }>(() => ({ byLeaf: {} }));
const set = (leaf: number, text: string) => useNextCommand.setState((s) => (s.byLeaf[leaf] === text || (!text && !s.byLeaf[leaf]) ? s : { byLeaf: { ...s.byLeaf, [leaf]: text } }));

const SYSTEM = `You predict the next command a developer will type in their terminal. Use what they ran before and how the last command ended: a failed one is often followed by its fix, an edit by a test, a commit by a push only when they push. Answer with exactly one command line, no explanation, no backticks. When nothing is clearly next, answer with a single dash.`;
const KEEP = 8;
const TAIL = 1_500;
const seen = new Map<number, Pick<FinishedCommand, "command" | "exitCode">[]>();
const DULL = /^(clear|cls|exit|logout|ls|dir|pwd|cd)\b/i;

export function nextPrompt(past: readonly Pick<FinishedCommand, "command" | "exitCode">[], last: Pick<FinishedCommand, "output" | "cwd">, shell: string): string {
  const out = (last.output ?? "").trimEnd().slice(-TAIL);
  return redactSensitive(
    [shell, last.cwd ? `Folder: ${last.cwd}` : "", `Commands so far, oldest first:\n${past.map((c) => `$ ${c.command}${c.exitCode ? `   (exit ${c.exitCode})` : ""}`).join("\n")}`, out ? `End of the last one's output:\n${out}` : ""].filter(Boolean).join("\n\n"),
  );
}

/** The suggestion, or nothing when it is none, the same again, or could do harm. */
export function usableNext(reply: string, last: string): string {
  if (/^\s*[-–—]\s*$/.test(reply)) return "";
  const c = cleanSuggestedCommand(reply);
  const text = c && "command" in c ? c.command.trim() : "";
  return !text || text === last.trim() || text.length > 200 || classifyCommand(text) ? "" : text;
}

export async function suggestNextCommand(cmd: FinishedCommand): Promise<void> {
  set(cmd.leafId, "");
  // Nothing of a private terminal is kept, let alone sent.
  if (cmd.isPrivate || !cmd.command.trim() || !getFeature("terminal.nextCommand")) return;
  const past = [...(seen.get(cmd.leafId) ?? []), { command: cmd.command, exitCode: cmd.exitCode }].slice(-KEEP);
  seen.set(cmd.leafId, past);
  const chat = useChatStore.getState();
  const model = getModel(chat.selectedModelId);
  if (app().activeTerminalLeaf() !== cmd.leafId || (DULL.test(cmd.command) && !cmd.exitCode) || isLocalModel(model.id) || overLimit()) return;
  if (providerNeedsKey(model.provider) && !chat.apiKeys[model.provider]) return;
  try {
    const reply = await askSmall(model.id, { system: SYSTEM, prompt: nextPrompt(past, cmd, IS_WINDOWS ? "Windows, PowerShell unless the commands show another shell" : IS_MAC ? "macOS" : "Linux") });
    // Another command was run meanwhile.
    if (seen.get(cmd.leafId) === past && !isLeafCommandRunning(cmd.leafId)) set(cmd.leafId, usableNext(reply, cmd.command));
  } catch {
    /* nothing is offered */
  }
}

/** Puts it at the prompt of a terminal, for the user to run. */
export function takeNextCommand(leaf = app().activeTerminalLeaf()): boolean {
  const text = leaf === null ? "" : useNextCommand.getState().byLeaf[leaf];
  if (leaf === null || !text || isLeafCommandRunning(leaf)) return false;
  set(leaf, "");
  writeToSession(leaf, text);
  return true;
}
export const dropNextCommand = (leaf: number) => set(leaf, "");
