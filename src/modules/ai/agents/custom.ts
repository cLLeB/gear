// Turns the user's own agent files (.claude/agents/*.md) into subagents.

import { allModels, getModel, type ModelId, type ProviderId } from "../config";
import type { CustomAgent } from "../custom/library";
import type { SubagentDef } from "./registry";

/** Claude Code's tool names → Gear's. */
const TOOL_NAMES: Record<string, string[]> = {
  read: ["read_file"],
  ls: ["list_directory"],
  grep: ["grep"],
  glob: ["glob"],
  websearch: ["web_search"],
  webfetch: ["web_fetch"],
  edit: ["edit", "multi_edit", "rename_symbol", "move_path", "copy_path"],
  multiedit: ["multi_edit"],
  write: ["write_file", "create_directory"],
  notebookedit: ["read_notebook", "edit_notebook"],
  bash: ["bash_run", "bash_background", "bash_logs", "bash_list", "bash_kill"],
  powershell: ["bash_run", "bash_background", "bash_logs", "bash_list", "bash_kill"],
  skill: ["use_skill"],
};
const GEAR_TOOL = /^[a-z][a-z0-9]*(_[a-z0-9]+)+$|^(grep|glob|edit|diagnostics)$/;

export function customSubagent(a: CustomAgent): SubagentDef {
  // As in Claude Code: a file that names no tools gets all of them.
  const named = a.tools.flatMap((t) => {
    const name = t.replace(/\(.*$/, "").trim();
    return TOOL_NAMES[name.toLowerCase()] ?? (name.startsWith("mcp__") || GEAR_TOOL.test(name) ? [name] : []);
  });
  const tools = a.tools.length && !a.tools.includes("*") ? [...new Set([...named, "list_directory"])] : ["*"];
  return { id: a.name, label: a.name, description: a.description.replace(/\s+/g, " ").slice(0, 400), tools, systemPrompt: a.prompt, model: a.model };
}

/** "haiku", "sonnet"… as the newest such model of the chat's own provider, else of another the user has a key for; else the chat's model. */
export function subagentModel(wanted: string | undefined, current: ModelId, usable?: (p: ProviderId) => boolean): ModelId {
  const w = wanted?.trim().toLowerCase();
  if (!w || w === "inherit") return current;
  const provider = getModel(current).provider;
  const mine = allModels().filter((m) => m.provider === provider);
  const named = (list: typeof mine) => (list.find((m) => m.id.toLowerCase() === w) ?? list.find((m) => m.id.toLowerCase().split(/[-./:]/).includes(w)))?.id;
  return named(mine) ?? (usable ? named(allModels().filter((m) => usable(m.provider))) : undefined) ?? current;
}
