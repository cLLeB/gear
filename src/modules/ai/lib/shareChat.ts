// /share: puts a chat on GitHub as a secret gist, through the user's own `gh`
// login, after showing what will be uploaded.

import type { UIMessage } from "@ai-sdk/react";
import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { toast } from "sonner";
import { openExternalUrl } from "@/lib/external-link";
import { quoteShellArg } from "@/lib/shellQuote";
import { openTextViewer } from "@/modules/compare/CompareDialog";
import { GH_PROBLEM_TEXT, ghProblem } from "@/modules/git-actions/github";
import { quickPick } from "@/modules/quick-pick";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { getOrCreateChat, useChatStore } from "../store/chatStore";
import { conversationMarkdown, fileNameFor } from "./exportConversation";
import { native } from "./native";
import { redactSensitive } from "./redact";

/** What goes up: keys and tokens blanked out, and the home folder's name with them. */
export function shareable(messages: UIMessage[], title: string, home: string): { text: string; hidden: number } {
  const plain = conversationMarkdown(messages, title);
  const safe = redactSensitive(plain);
  const hidden = (safe.match(/<REDACTED[^>]*>/g) ?? []).length - (plain.match(/<REDACTED[^>]*>/g) ?? []).length;
  const h = home.replace(/[\\/]+$/, "");
  const forms = h ? [h, h.replace(/\\/g, "/"), h.replace(/\//g, "\\")] : [];
  return { text: [...new Set(forms)].reduce((t, f) => t.split(f).join("~"), safe), hidden };
}

export async function shareChat(): Promise<void> {
  const s = useChatStore.getState();
  const id = s.activeSessionId;
  const messages = id ? getOrCreateChat(id).messages : [];
  if (!messages.length) return void toast.info("There is nothing to share yet");
  const title = s.sessions.find((x) => x.id === id)?.title || "Chat";
  const home = await homeDir().catch(() => "");
  const { text, hidden } = shareable(messages, title, home);
  for (;;) {
    const pick = await quickPick<"go" | "look">(
      [
        { label: "Upload to GitHub as a secret gist", description: "Anyone with the link can read it", value: "go" },
        { label: "Read it first", description: `${Math.ceil(text.length / 1024)} KB${hidden ? ` · ${hidden} key${hidden === 1 ? "" : "s"} or password${hidden === 1 ? "" : "s"} blanked out` : ""}`, value: "look" },
      ],
      { title: `Share "${title}"`, placeholder: "Your messages and the AI's replies, without tool output" },
    );
    if (!pick) return;
    if (pick === "go") break;
    openTextViewer(fileNameFor(title), text, "chat.md");
    return;
  }
  const dir = `${home.replace(/[\\/]+$/, "").replace(/\\/g, "/")}/.gear/share`;
  const file = `${dir}/${fileNameFor(title)}`;
  const t = toast.loading("Uploading…");
  try {
    await native.createDir(dir).catch(() => {});
    await native.writeFile(file, text);
    const out = await native.runCommand(`gh gist create ${quoteShellArg(file)} --desc ${quoteShellArg(title)}`, dir, 60);
    const url = out.stdout.match(/https:\/\/\S+/)?.[0];
    if (out.exit_code !== 0 || !url) {
      const problem = ghProblem(out.exit_code, out.stderr);
      const why = problem === "other" ? { title: "Couldn't share the chat", description: (out.stderr || out.stdout).trim().slice(0, 300) } : GH_PROBLEM_TEXT[problem];
      return void toast.error(why.title, { id: t, description: why.description });
    }
    await navigator.clipboard.writeText(url).catch(() => {});
    toast.success("Shared; the link is on your clipboard", { id: t, description: url, action: { label: "Open", onClick: () => void openExternalUrl(url) } });
  } catch (e) {
    toast.error("Couldn't share the chat", { id: t, description: e instanceof Error ? e.message : String(e) });
  } finally {
    await invoke("fs_delete", { path: file, workspace: currentWorkspaceEnv() }).catch(() => {});
  }
}
