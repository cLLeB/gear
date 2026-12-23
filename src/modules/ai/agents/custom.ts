// Turns the user's own agent files (.claude/agents/*.md) into subagents.

import { allModels, getModel, type ModelId } from "../config";
import type { CustomAgent } from "../custom/library";
import type { SubagentDef } from "./registry";

/** Claude Code's tool names → Gear's. Subagents only read, so the rest is left out. */
const TOOL_NAMES: Record<string, string[]> = {
  read: ["read_file"],
  ls: ["list_directory"],
  grep: ["grep"],
  glob: ["glob"],
  websearch: ["web_search"],
};
const DEFAULT_TOOLS = ["read_file", "list_directory", "grep", "glob", "web_search"];

export function customSubagent(a: CustomAgent): SubagentDef {
  const mapped = [...new Set(a.tools.flatMap((t) => TOOL_NAMES[t.replace(/\(.*$/, "").toLowerCase()] ?? (DEFAULT_TOOLS.includes(t) ? [t] : [])))];
  const dropped = a.tools.some((t) => /^(edit|write|bash|multiedit|notebookedit)/i.test(t));
  const note = dropped || !a.tools.length ? "\n\nIn Gear you can read and search but not edit files or run commands: report the exact changes or commands instead." : "";
  return { id: a.name, label: a.name, description: a.description.replace(/\s+/g, " ").slice(0, 400), tools: mapped.length ? [...new Set([...mapped, "list_directory"])] : DEFAULT_TOOLS, systemPrompt: a.prompt + note, model: a.model };
}

/** "haiku", "sonnet"… as the newest such model of the chat's own provider; else the chat's model. */
export function subagentModel(wanted: string | undefined, current: ModelId): ModelId {
  const w = wanted?.trim().toLowerCase();
  if (!w || w === "inherit") return current;
  const provider = getModel(current).provider;
  const mine = allModels().filter((m) => m.provider === provider);
  return (mine.find((m) => m.id === w) ?? mine.find((m) => m.id.split(/[-.]/).includes(w)))?.id ?? current;
}
