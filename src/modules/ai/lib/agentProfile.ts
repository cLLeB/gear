// What comes with an agent besides its instructions: the model it runs on,
// what it may do without asking, and whether it may change anything at all.

import type { ToolSet } from "ai";
import { toast } from "sonner";
import { getModel, isKnownModelId, providerNeedsKey } from "../config";
import type { Agent } from "./agents";
import { setActiveMode } from "./permissions";

/** All a read-only agent gets: looking, thinking and asking. Servers' tools aren't known to only read. */
const LOOKS = new Set([
  "read_file", "list_directory", "grep", "glob", "search_code", "search_docs", "code_lookup", "diagnostics", "read_notebook",
  "web_fetch", "web_search", "read_mcp_resource", "browser_read", "browser_screenshot", "browser_console",
  "terminal_read", "get_terminal_output", "bash_logs", "bash_list", "use_skill", "ask_user", "todo_write", "suggest_command", "present_plan",
]);

export const readOnlyTools = (tools: ToolSet): ToolSet => Object.fromEntries(Object.entries(tools).filter(([name]) => LOOKS.has(name)));

export const READ_ONLY_NOTE = "\n\nYou are a read-only agent: you have no tools that change files or run commands. When something should be changed, say exactly what and where, and leave it to the user.";

/** Switches to the model and the permissions the agent asks for. */
export async function applyProfile(agent: Agent): Promise<void> {
  if (agent.mode) setActiveMode(agent.mode);
  if (!agent.modelId) return;
  const { useChatStore } = await import("../store/chatStore");
  const s = useChatStore.getState();
  if (s.selectedModelId === agent.modelId) return;
  const info = isKnownModelId(agent.modelId) ? getModel(agent.modelId) : null;
  if (!info || (providerNeedsKey(info.provider) && !s.apiKeys[info.provider])) return void toast.info(`${agent.name} wants a model that isn't available`, { description: `${info?.label ?? agent.modelId}. It runs on ${getModel(s.selectedModelId).label} instead.` });
  s.setSelectedModelId(agent.modelId);
}
