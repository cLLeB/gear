// Palette commands for MCP servers: see their status, reconnect, edit config.

import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { memoryFile } from "@/modules/ai/lib/memory";
import { native } from "@/modules/ai/lib/native";
import { openChatLibrary } from "@/modules/ai/library/ChatLibrary";
import { addNeverRule } from "@/modules/ai/components/GearModePicker";
import { showHooks } from "@/modules/ai/lib/hookActions";
import { chooseCheck } from "@/modules/ai/components/CheckStrip";
import { openUsage } from "@/modules/ai/components/UsageDialog";
import { quickPick } from "@/modules/quick-pick";
import { forgetTokens, loadTokens } from "./auth";
import { importMcpServers } from "./importServers";
import { ensureMcp, restartMcp, serverUrl, signInTo, useMcpStore } from "./manager";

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
  const icon = { ready: "●", connecting: "○", failed: "✕", disabled: "–", signin: "→" } as const;
  const pick = await quickPick<string>(
    [
      ...servers.map((s) => ({
        label: `${icon[s.state]} ${s.name}`,
        description: s.state === "ready" ? `${s.tools} tool${s.tools === 1 ? "" : "s"}` : s.state === "signin" ? "sign in to use it" : s.state,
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

export const MCP_ACTIONS = [
  { id: "ai.checkAfterEdits", label: "AI: Check the project after AI edits…", keywords: ["test", "lint", "typecheck", "auto", "verify", "fix", "loop"], run: chooseCheck },
  { id: "ai.usage", label: "AI: Usage and monthly limit…", keywords: ["cost", "tokens", "spend", "budget", "billing", "price"], run: async () => openUsage() },
  { id: "ai.chats", label: "AI: Search all chats…", keywords: ["history", "conversations", "find", "sessions", "resume", "continue", "rename", "pin"], run: async () => openChatLibrary() },
  { id: "ai.memory", label: "AI: Edit what Gear remembers about me…", keywords: ["memory", "remember", "preferences", "rules", "personal", "instructions"], run: editMemory },
  { id: "ai.mcpServers", label: "AI: MCP servers…", keywords: ["mcp", "model context protocol", "tools", "servers", "integrations", "ai"], run: showMcpServers },
  { id: "ai.mcpImport", label: "AI: Import MCP servers from other apps…", keywords: ["mcp", "import", "claude", "cursor", "codex", "gemini", "windsurf", "vs code", "zed"], run: importMcpServers },
  { id: "ai.hooks", label: "AI: Hooks…", keywords: ["hook", "automation", "before", "after", "tool", "command", "claude", "settings", "lint", "format"], run: showHooks },
  { id: "ai.never", label: "AI: Never allow…", keywords: ["deny", "block", "forbid", "permission", "rule", "protect", "secret"], run: addNeverRule },
];
