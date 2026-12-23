import { needsApproval } from "../lib/permissions";

export type ToolContext = {
  /** Active terminal tab cwd, used to resolve relative paths. Null = home. */
  getCwd: () => string | null;
  /** Workspace root (explorer root). Used by tools that operate over the project. */
  getWorkspaceRoot: () => string | null;
  /** Last N lines of the active terminal buffer (or null if not a terminal tab). */
  getTerminalContext: () => string | null;
  isActiveTerminalPrivate: () => boolean;
  /**
   * Type a string into the active terminal at the prompt — without executing.
   * Returns false if there is no active terminal tab to inject into.
   */
  injectIntoActivePty: (text: string) => boolean;
  /** Open a new preview tab (in-app iframe) at the given URL. */
  openPreview: (url: string) => boolean;
  /** Spawn a Claude Code agent in a new terminal tab, bound to this session. */
  spawnAgent: (prompt: string) => { tabId: number; leafId: number } | null;
  /** Read the terminal scrollback tail of a managed agent's leaf. */
  readAgentOutput: (leafId: number) => string | null;
  readCache: Map<string, { size: number; hash: number }>;
  /** Edits are queued for one review instead of written. */
  planning: () => boolean;
  /** Whether this is the chat on screen. */
  inFront?: () => boolean;
  /** The repository a copy of the project belongs to, which git has to write to. */
  gitDir?: () => string | null;
  /** Names the shell its commands run in, when it isn't the chat's own. */
  shellId?: () => string;
  /** Active chat session id — used by tools that persist per-session state (todos). */
  getSessionId: () => string | null;
};

/** The permission check for a tool: true when the user has to approve this call. */
export function asksFirst(tool: string, ctx: ToolContext): (input: unknown) => boolean {
  return (input) =>
    needsApproval(tool, (input ?? {}) as Record<string, unknown>, {
      root: ctx.getWorkspaceRoot(),
      planning: ctx.planning(),
      resolve: (p) => {
        try {
          return resolvePath(p, ctx.getCwd());
        } catch {
          return null;
        }
      },
    });
}

export function resolvePath(rawPath: string, cwd: string | null): string {
  if (rawPath.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(rawPath))
    return rawPath;
  if (!cwd)
    throw new Error(
      `cannot resolve relative path "${rawPath}": no active terminal cwd. Pass an absolute path.`,
    );
  const sep = cwd.includes("\\") && !cwd.includes("/") ? "\\" : "/";
  return cwd.endsWith(sep) ? `${cwd}${rawPath}` : `${cwd}${sep}${rawPath}`;
}
