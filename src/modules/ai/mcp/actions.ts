// Palette commands for MCP servers: see their status, reconnect, edit config.

import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { openContext } from "@/modules/ai/lib/contextParts";
import { autoNotes, memoryFile, setAutoNotes } from "@/modules/ai/lib/memory";
import { forgetCachedRules } from "@/modules/ai/lib/transport";
import { native } from "@/modules/ai/lib/native";
import { openChatLibrary } from "@/modules/ai/library/ChatLibrary";
import { addNeverRule } from "@/modules/ai/components/GearModePicker";
import { AGENT_GOAL, goalPrompt, setGoal } from "@/modules/ai/lib/goal";
import { setSuggestions, useSuggestion } from "@/modules/ai/lib/chatExtras";
import { useFollow } from "@/modules/ai/lib/follow";
import { showHooks } from "@/modules/ai/lib/hookActions";
import { showSchedules } from "@/modules/ai/lib/scheduleActions";
import { chooseCheck } from "@/modules/ai/components/CheckStrip";
import { openUsage } from "@/modules/ai/components/UsageDialog";
import { useAcpStore } from "@/modules/ai/acp/store";
import { originRoot } from "@/modules/ai/lib/sessionPlace";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { inputBox, quickPick } from "@/modules/quick-pick";
import { toggleConversation } from "@/modules/voice/conversation";
import { forgetTokens, loadTokens } from "./auth";
import { importMcpServers } from "./importServers";
import { approveServers, ensureMcp, restartMcp, serverUrl, signInTo, useMcpStore } from "./manager";

const STARTER = `{
  "mcpServers": {
    "example-local": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-everything"],
      "disabled": true
    },
    "example-remote": {
      "type": "http",
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer \${EXAMPLE_TOKEN}" },
      "disabled": true
    }
  }
}
`;

async function openConfig(root: string): Promise<void> {
  const path = `${root.replace(/[\\/]+$/, "")}/.mcp.json`;
  const exists = await native.readFile(path).then(() => true).catch(() => false);
  if (!exists) await native.writeFile(path, STARTER, "user");
  app().openFile(path);
}

export async function showMcpServers(): Promise<void> {
  const root = app().workspaceRoot();
  const t = toast.loading("Connecting MCP servers…");
  await ensureMcp(root).catch(() => {});
  toast.dismiss(t);
  const { servers, configFiles } = useMcpStore.getState();
  const icon = { ready: "●", connecting: "○", failed: "✕", disabled: "–", signin: "→", unapproved: "?" } as const;
  const pick = await quickPick<string>(
    [
      ...servers.map((s) => ({
        label: `${icon[s.state]} ${s.name}`,
        description: s.state === "ready" ? `${s.tools} tool${s.tools === 1 ? "" : "s"}` : s.state === "signin" ? "sign in to use it" : s.state === "unapproved" ? "waits for your OK" : s.state,
        detail: s.error ?? s.source,
        value: `server:${s.name}`,
      })),
      { label: "↻ Reconnect all servers", value: "restart" },
      { label: "⇩ Import servers from other apps…", description: "Claude, Cursor, VS Code, Codex, Gemini…", value: "import" },
      ...(root ? [{ label: "✎ Edit this workspace's .mcp.json", description: configFiles.length ? undefined : "creates a starter file", value: "edit" }] : []),
    ],
    { title: servers.length ? "MCP servers" : "No MCP servers configured", placeholder: "Servers come from .mcp.json, .gear/mcp.json and ~/.gear/mcp.json" },
  );
  if (pick === "import") return importMcpServers();
  if (pick === "restart") {
    await restartMcp(root);
    const ready = useMcpStore.getState().servers.filter((s) => s.state === "ready").length;
    toast.success(`${ready} MCP server${ready === 1 ? "" : "s"} connected`);
  } else if (pick === "edit" && root) await openConfig(root);
  else if (pick?.startsWith("server:")) {
    const s = useMcpStore.getState().servers.find((x) => `server:${x.name}` === pick);
    if (s?.state === "signin") return signInTo(s.name);
    if (s?.state === "unapproved") return approveServers(root, s.name);
    const url = s && serverUrl(s.name);
    if (s && url && (await loadTokens(url))) {
      const next = await quickPick([{ label: "Open its config", value: "open" }, { label: "Sign out", description: "forgets the token on this computer", value: "out" }], { title: s.name });
      if (next === "out") {
        await forgetTokens(url);
        await restartMcp(root);
        toast.success(`Signed out of ${s.name}`);
      }
      if (next !== "open") return;
    }
    if (s?.error) toast.error(`${s.name} failed`, { description: s.error });
    else if (s) app().openFile(s.source);
  }
}

/** What Gear remembers, and where. */
export async function showMemory(): Promise<void> {
  const root = app().workspaceRoot();
  const on = autoNotes();
  const notes = await memoryFile("notes", root);
  const written = notes ? await native.readFile(notes).then((r) => (r.kind === "text" ? r.content.split("\n").filter((l) => l.startsWith("- ")).length : 0), () => 0) : 0;
  const pick = await quickPick(
    [
      { label: "About me", description: "in every project", detail: "~/.gear/AGENTS.md", value: "me" },
      ...(root ? [{ label: "About this project", description: "shared with everyone who has the repository", detail: "AGENTS.md", value: "project" }] : []),
      ...(written ? [{ label: "What the AI noted by itself here", description: `${written} note${written === 1 ? "" : "s"}, only on this computer`, value: "notes" }] : []),
      { label: on ? "Stop taking notes by itself" : "Let it take notes by itself", description: on ? "it learns how your projects build, and what to avoid" : "about how your projects build, and what to avoid", value: "auto" },
    ],
    { title: "What Gear remembers" },
  );
  if (pick === "me") return editMemory();
  if (pick === "project") return app().openFile((await memoryFile("project", root))!);
  if (pick === "notes" && notes) return app().openFile(notes);
  if (pick === "auto") {
    setAutoNotes(!on);
    forgetCachedRules();
    toast.success(on ? "It no longer takes notes by itself" : "It takes notes by itself now");
  }
}

/** The personal notes, as the plain file they are. */
export async function editMemory(): Promise<void> {
  const path = await memoryFile("me", null);
  if (!path) return;
  if (!(await native.readFile(path).then(() => true, () => false))) {
    await native.createDir(path.replace(/\/[^/]+$/, "")).catch(() => {});
    await native.writeFile(path, "# My rules for AI agents\n\n## Remembered\n", "user");
  }
  app().openFile(path);
}

/** For whichever AI is chosen: Claude Code, Codex and Gemini go on until it's reached too. */
async function askGoal(): Promise<void> {
  const text = (await inputBox({ title: "Keep going until…", placeholder: "all tests pass and the linter is clean", prompt: "Say what has to be true at the end. It is checked after every turn against what the AI ran." }))?.trim();
  if (!text) return;
  const acp = useAcpStore.getState();
  const { mini, openMini, activeSessionId } = useChatStore.getState();
  if (!mini.open) openMini();
  if (acp.engine !== "gear") {
    setGoal(AGENT_GOAL, text);
    return acp.send(goalPrompt(text));
  }
  if (!activeSessionId) return;
  const { cantRun, sendTo, textParts } = await import("@/modules/ai/lib/startRun");
  const no = cantRun();
  if (no) return void toast.error("Can't start", { description: no });
  setGoal(activeSessionId, text);
  await sendTo(activeSessionId, textParts(goalPrompt(text)));
}

export const MCP_ACTIONS = [
  { id: "ai.checkAfterEdits", label: "AI: Check the project after AI edits…", keywords: ["test", "lint", "typecheck", "auto", "verify", "fix", "loop"], run: chooseCheck },
  { id: "ai.usage", label: "AI: Usage and monthly limit…", keywords: ["cost", "tokens", "spend", "budget", "billing", "price"], run: async () => openUsage() },
  { id: "ai.context", label: "AI: What fills the context…", keywords: ["context", "window", "tokens", "breakdown", "full", "compact"], run: async () => {
    const id = useChatStore.getState().activeSessionId;
    if (id) openContext(id);
  } },
  { id: "ai.chats", label: "AI: Search all chats…", keywords: ["history", "conversations", "find", "sessions", "resume", "continue", "rename", "pin"], run: async () => openChatLibrary() },
  { id: "ai.memory", label: "AI: What Gear remembers…", keywords: ["memory", "remember", "preferences", "rules", "personal", "instructions", "notes"], run: showMemory },
  { id: "ai.search", label: "AI: Search the project by meaning…", keywords: ["semantic", "embedding", "index", "vector", "codebase", "find"], run: async () => (await import("../search/actions")).chooseSearch() },
  { id: "ai.docs", label: "AI: Documentation it can use…", keywords: ["docs", "documentation", "reference", "manual", "site", "crawl"], run: async () => (await import("../search/actions")).showDocs() },
  { id: "ai.mcpServers", label: "AI: MCP servers…", keywords: ["mcp", "model context protocol", "tools", "servers", "integrations", "ai"], run: showMcpServers },
  { id: "ai.mcpImport", label: "AI: Import MCP servers from other apps…", keywords: ["mcp", "import", "claude", "cursor", "codex", "gemini", "windsurf", "vs code", "zed"], run: importMcpServers },
  { id: "ai.hooks", label: "AI: Hooks…", keywords: ["hook", "automation", "before", "after", "tool", "command", "claude", "settings", "lint", "format"], run: showHooks },
  { id: "ai.parallel", label: "AI: Start another agent in its own copy…", keywords: ["parallel", "background", "worktree", "agent", "side by side", "isolated"], run: async () => useChatStore.getState().focusInput("/parallel ") },
  { id: "ai.goal", label: "AI: Keep going until…", keywords: ["goal", "until", "autonomous", "loop", "done", "condition"], run: askGoal },
  { id: "ai.schedules", label: "AI: Scheduled prompts…", keywords: ["schedule", "cron", "daily", "every", "loop", "repeat", "timer", "automation"], run: showSchedules },
  { id: "ai.follow", label: "AI: Follow it through the files (on or off)", keywords: ["follow", "agent", "watch", "show", "file", "open"], run: async () => {
    const { on, set } = useFollow.getState();
    set(!on);
    toast.success(on ? "No longer following the AI" : "Following the AI through the files");
  } },
  { id: "ai.compare", label: "AI: Give a task to several models…", keywords: ["compare", "best of", "models", "race", "arena", "side by side"], run: async () => useChatStore.getState().focusInput("/compare ") },
  { id: "ai.style", label: "AI: How it answers…", keywords: ["style", "output", "tone", "brief", "explain", "teach", "learning", "verbose"], run: async () => (await import("../lib/styles")).chooseStyle() },
  { id: "ai.install", label: "AI: Add skills, commands and agents from GitHub…", keywords: ["skill", "plugin", "install", "marketplace", "download"], run: async () => (await import("../custom/install")).installSkills() },
  { id: "ai.addDir", label: "AI: Folders it may work in besides the project…", keywords: ["add dir", "extra", "multi-root", "folder", "workspace"], run: async () => (await import("../lib/extraDirs")).addDir("", originRoot(useChatStore.getState().activeSessionId)) },
  { id: "ai.images", label: "AI: Model for pictures…", keywords: ["image", "picture", "draw", "generate", "dall-e", "imagen"], run: async () => (await import("../lib/imageModels")).chooseImageModel() },
  { id: "ai.share", label: "AI: Share this chat…", keywords: ["gist", "github", "link", "export", "publish"], run: async () => (await import("../lib/shareChat")).shareChat() },
  { id: "ai.suggest", label: "AI: Suggest what to say next (on or off)", keywords: ["suggestion", "reply", "prompt", "predict", "next"], run: async () => {
    const on = !useSuggestion.getState().on;
    setSuggestions(on);
    toast.success(on ? "Suggestions are on" : "Suggestions are off", { description: on ? "After a reply, the message box offers what you may say next. Tab takes it. Claude Code joins in from its next start." : undefined });
  } },
  { id: "ai.talk", label: "AI: Talk with it hands-free (start or end)", keywords: ["voice", "speech", "conversation", "call", "speak", "microphone", "aloud"], run: () => {
    useChatStore.getState().openMini();
    toggleConversation();
  } },
  { id: "ai.recap", label: "AI: Recap this chat", keywords: ["summary", "status", "where", "resume", "catch up"], run: async () => {
    useChatStore.getState().openMini();
    await (await import("../lib/aside")).recap();
  } },
  { id: "ai.never", label: "AI: Never allow…", keywords: ["deny", "block", "forbid", "permission", "rule", "protect", "secret"], run: addNeverRule },
];
