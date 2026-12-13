// Hand something to the AI panel's agent from anywhere in the app: it opens
// the panel, attaches the text as a chip, and (optionally) sends the request.

import { useChatStore } from "../store/chatStore";

export type AiAttachDetail = { name: string; text: string; prompt?: string; send?: boolean };

export const AI_ATTACH_EVENT = "gear:ai-attach";

export function sendToAi(detail: AiAttachDetail): void {
  const chat = useChatStore.getState();
  chat.openMini();
  chat.openPanel();
  window.dispatchEvent(new CustomEvent<AiAttachDetail>(AI_ATTACH_EVENT, { detail }));
}

/** The request for a failed command. */
export function fixPrompt(command: string, exitCode: number | null): string {
  return `\`${command}\` failed${exitCode !== null ? ` (exit ${exitCode})` : ""}. Its output is attached. Find the cause and fix it.`;
}
