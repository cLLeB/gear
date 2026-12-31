import type { AgentCommand } from "./store";

/** Commands matching what follows "/": names starting with it, then names containing it, then descriptions. */
export function matchCommands(commands: AgentCommand[], query: string): AgentCommand[] {
  const q = query.toLowerCase();
  if (!q) return commands;
  const rank = (c: AgentCommand) => {
    const name = c.name.toLowerCase();
    if (name.startsWith(q)) return 0;
    if (name.includes(q)) return 1;
    if (c.description.toLowerCase().includes(q)) return 2;
    return -1;
  };
  return commands
    .map((c, i) => ({ c, i, r: rank(c) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.c);
}

/** Commands Gear answers itself in an agent's chat. */
export const GEAR_STATUS: AgentCommand = { name: "status", description: "Model, context, plan limits and account of this session" };
export const GEAR_PARALLEL: AgentCommand = { name: "parallel", description: "Start a task in a new chat with its own copy of the project, and stay here", hint: "<task>" };

export const GEAR_BTW: AgentCommand = { name: "btw", description: "Ask something on the side: the chat isn't changed, and the agent keeps working", hint: "<question>" };

/** What follows "/name" for one of `names`, "" when nothing does; null when the message is something else or the agent has such a command itself. */
function gearCommand(names: string, message: string, commands: readonly AgentCommand[]): string | null {
  const m = new RegExp(`^/(${names})(?:\\s+([\\s\\S]*))?$`, "i").exec(message.trim());
  if (!m || commands.some((c) => c.name.toLowerCase() === m[1].toLowerCase())) return null;
  return (m[2] ?? "").trim();
}

/** The task of "/parallel <task>" (or "/bg"). */
export const parallelTask = (message: string, commands: readonly AgentCommand[]) => gearCommand("parallel|bg", message, commands);

/** The question of "/btw <question>". */
export const sideQuestion = (message: string, commands: readonly AgentCommand[]) => gearCommand("btw", message, commands);

/**
 * Enter on "/name" in an agent's chat sends it as typed when it is the whole
 * message and either names a command exactly or starts no command's name.
 */
export function sendsAsTyped(query: string, message: string, items: readonly { kind: string; name?: string }[]): boolean {
  const q = query.toLowerCase();
  if (!q || message.trim().toLowerCase() !== `/${q}`) return false;
  const names = items.filter((i) => i.kind === "agent" && i.name).map((i) => (i.name as string).toLowerCase());
  return names.includes(q) || !names.some((n) => n.startsWith(q));
}
