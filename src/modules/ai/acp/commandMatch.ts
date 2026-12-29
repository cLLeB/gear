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

/** The one command Gear answers itself in an agent's chat. */
export const GEAR_STATUS: AgentCommand = { name: "status", description: "Model, context, plan limits and account of this session" };
