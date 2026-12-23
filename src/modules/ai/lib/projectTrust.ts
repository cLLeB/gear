// Files in a project can name commands to run (hooks, MCP servers). Someone
// else may have written them, so they run only after the user has seen exactly
// those commands and said yes. A change asks again.

import { normalize } from "./permissions";

const KEY = "gear.ai.trustedFiles";
type Kind = "hooks" | "mcp" | "setup";

function load(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** The commands as one text: what was approved, word for word. */
const seal = (what: readonly string[]) => [...what].sort().join("\n\u0000");

export const isTrusted = (kind: Kind, place: string, what: readonly string[]): boolean => load()[`${kind}:${normalize(place)}`] === seal(what);

export function trust(kind: Kind, place: string, what: readonly string[]): void {
  localStorage.setItem(KEY, JSON.stringify({ ...load(), [`${kind}:${normalize(place)}`]: seal(what) }));
}
