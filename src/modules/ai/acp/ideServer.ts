// Gear's IDE tools for an agent that runs in the AI panel (Claude Code):
// what the language servers know, the user's selection, the open files, and
// a way to show a file. Served as an MCP server over the ACP connection
// itself ("mcp/message"), so nothing listens on a port.

import { asSchema, type Tool } from "ai";
import { z } from "zod";
import { app } from "@/app/appBridge";
import { getActiveEditor } from "@/modules/editor/lib/activeEditor";
import type { ToolContext } from "../tools/context";

/** How the agent is told about the server in session/new. */
export const IDE_SERVER = { type: "acp", name: "gear", serverId: "gear-ide" } as const;

const PROTOCOL = "2026-07-28";
const INSTRUCTIONS =
  "Gear is the IDE the user is working in. Its language servers know the project's errors and symbols without running a build: use `diagnostics` after editing files and when the user mentions an error, and `code_lookup` to find definitions and uses. `editor_selection` is what the user has selected right now (\"this\", \"here\"), `open_editors` the files they have open, `terminal_output` the last command they ran in Gear's terminal and what it printed, and `open_file` shows a file to the user at a line.";

export interface McpEnvelope {
  serverId?: string;
  requestId?: string | number;
  method?: string;
  params?: Record<string, unknown> | null;
}

/** What to answer: an MCP result, or an MCP error. */
export type McpOutcome = { result: unknown } | { error: { code: number; message: string } };

type Served = { description: string; inputSchema: unknown; run: (input: Record<string, unknown>) => Promise<unknown> };

const relative = (path: string, root: string | null) => {
  const p = path.replace(/\\/g, "/");
  const r = (root ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  return r && p.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? p.slice(r.length + 1) : p;
};

const absolute = (path: string, root: string | null) => (/^([a-zA-Z]:)?[\\/]/.test(path) || !root ? path : `${root.replace(/[\\/]+$/, "")}/${path}`);

/** The command that finished last in any of Gear's terminals that isn't private. */
async function lastTerminalCommand() {
  const { leafIds } = await import("@/modules/terminal");
  const { lastFinishedCommand } = await import("@/modules/terminal/lib/useTerminalSession");
  const leaves = app()
    .tabs()
    .flatMap((t) => (t.kind === "terminal" ? leafIds(t.paneTree) : []));
  return (
    leaves
      .map((l) => lastFinishedCommand(l))
      .filter((c) => c && !c.isPrivate)
      .sort((a, b) => b!.finishedAt - a!.finishedAt)[0] ?? null
  );
}

/** The tools, for the folder the agent works in. */
export async function ideTools(root: string | null): Promise<Record<string, Served>> {
  const ctx = {
    getCwd: () => root,
    getWorkspaceRoot: () => root,
    getTerminalContext: () => null,
    isActiveTerminalPrivate: () => false,
    injectIntoActivePty: () => false,
    openPreview: () => false,
    spawnAgent: () => null,
    readAgentOutput: () => null,
    readCache: new Map(),
    planning: () => false,
    getSessionId: () => null,
  } satisfies ToolContext;
  const { buildCodeTools } = await import("../tools/code");
  const code = buildCodeTools(ctx) as Record<string, Tool>;
  const out: Record<string, Served> = {};
  for (const name of ["diagnostics", "code_lookup"]) {
    const t = code[name];
    if (!t?.execute) continue;
    out[name] = {
      description: t.description ?? name,
      inputSchema: await Promise.resolve(asSchema(t.inputSchema as never).jsonSchema),
      run: (input) => Promise.resolve(t.execute!(input as never, { toolCallId: "gear-ide", messages: [] } as never)),
    };
  }
  const schema = (s: z.ZodType) => asSchema(s as never).jsonSchema;
  out.editor_selection = {
    description: "The file the user is looking at in Gear's editor, with what they have selected (text and lines), or the line the cursor is on.",
    inputSchema: await Promise.resolve(schema(z.object({}))),
    run: async () => {
      const ed = getActiveEditor();
      if (!ed?.path) return { note: "No file is open in the editor." };
      const { state } = ed.view;
      const sel = state.selection.main;
      const from = state.doc.lineAt(sel.from).number;
      const to = state.doc.lineAt(sel.to).number;
      return sel.empty ? { path: relative(ed.path, root), cursorLine: from, text: "" } : { path: relative(ed.path, root), lines: `${from}-${to}`, text: state.sliceDoc(sel.from, sel.to).slice(0, 20_000) };
    },
  };
  out.open_editors = {
    description: "The files open in Gear's editor tabs, the one in front first.",
    inputSchema: await Promise.resolve(schema(z.object({}))),
    run: async () => {
      const a = app();
      const front = a.tabs().find((t) => t.id === a.activeTabId());
      const files = a.tabs().flatMap((t) => ("path" in t && typeof t.path === "string" && t.kind === "editor" ? [{ path: relative(t.path, root), front: t === front, unsaved: !!(t as { dirty?: boolean }).dirty }] : []));
      return { files: files.sort((x, y) => Number(y.front) - Number(x.front)) };
    },
  };
  out.terminal_output = {
    description: "The last command the user ran in Gear's terminals, with its exit code and what it printed. Use it when the user says something failed or points at their terminal. Private terminals are left out.",
    inputSchema: await Promise.resolve(schema(z.object({}))),
    run: async () => {
      const last = await lastTerminalCommand();
      if (!last) return { note: "No command has finished in Gear's terminals yet (or only in private ones)." };
      const output = last.output ?? "";
      return {
        command: last.command,
        exitCode: last.exitCode,
        folder: last.cwd,
        ...(last.durationMs != null ? { seconds: Math.round(last.durationMs / 100) / 10 } : {}),
        output: output.length > 20_000 ? `…${output.slice(-20_000)}` : output,
      };
    },
  };
  out.open_file = {
    description: "Show a file to the user in Gear's editor, at a line if given. Use it to point at what you are talking about.",
    inputSchema: await Promise.resolve(schema(z.object({ path: z.string(), line: z.number().int().positive().optional() }))),
    run: async (input) => {
      const path = String(input.path ?? "");
      if (!path) return { error: "No path." };
      app().openFile(absolute(path, root), typeof input.line === "number" ? input.line : undefined);
      return { opened: relative(path, root) };
    },
  };
  return out;
}

/** Answers one MCP request the agent sent over ACP. */
export async function answerMcp(env: McpEnvelope, root: string | null): Promise<McpOutcome> {
  const params = env.params ?? {};
  switch (env.method) {
    case "server/discover":
      return { result: { resultType: "complete", supportedVersions: [PROTOCOL], capabilities: { tools: {} }, _meta: { "io.modelcontextprotocol/serverInfo": { name: "gear", version: "1" } }, instructions: INSTRUCTIONS } };
    case "initialize":
      // Older clients still begin with a handshake.
      return { result: { protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "gear", version: "1" }, instructions: INSTRUCTIONS } };
    case "ping":
      return { result: {} };
    case "tools/list": {
      const tools = await ideTools(root);
      return { result: { resultType: "complete", tools: Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema })) } };
    }
    case "tools/call": {
      const name = String(params.name ?? "");
      const tool = (await ideTools(root))[name];
      if (!tool) return { error: { code: -32602, message: `Unknown tool: ${name}` } };
      try {
        const value = await tool.run((params.arguments as Record<string, unknown>) ?? {});
        const failed = !!value && typeof value === "object" && "error" in value;
        return { result: { resultType: "complete", content: [{ type: "text", text: JSON.stringify(value, null, 1) }], ...(failed ? { isError: true } : {}) } };
      } catch (e) {
        return { result: { resultType: "complete", content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true } };
      }
    }
    default:
      return { error: { code: -32601, message: `Gear's IDE server has no ${env.method}` } };
  }
}
