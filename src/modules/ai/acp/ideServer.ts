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
/** A tool result that is a picture (a screenshot), sent as an image. */
const PICTURE = "__picture";
const INSTRUCTIONS =
  "Gear is the IDE the user is working in. Its language servers know the project's errors and symbols without running a build: use `diagnostics` after editing files and when the user mentions an error, and `code_lookup` to find definitions and uses. `editor_selection` is what the user has selected right now (\"this\", \"here\"), `open_editors` the files they have open, `terminal_output` the last command they ran in Gear's terminal and what it printed, `debug_state` and `debug_evaluate` where their program is paused in Gear's debugger and its values, `android_devices`, `android_screenshot`, `android_logcat` (optionally one app's), `android_app` and `android_install` the phone or tablet the user tests on, and `open_file` shows a file to the user at a line. The browser_* tools use Gear's browser pane on the project's local dev server: open a page, read it, click and type, take a screenshot and read its console, to check your work in the running app instead of writing browser scripts.";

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

/** The debug session the user is in (a paused one first), and the frame they look at. */
async function pausedSession() {
  const { useDebugStore } = await import("@/modules/debug/store");
  const d = useDebugStore.getState();
  const entry = d.sessions.find((x) => x.id === d.activeId && x.state.status === "stopped") ?? d.sessions.find((x) => x.state.status === "stopped") ?? d.sessions.find((x) => x.id === d.activeId) ?? d.sessions[0];
  if (!entry) return null;
  const frames = entry.state.frames;
  return { entry, frame: frames.find((f) => f.id === d.selectedFrameId) ?? frames[0] ?? null };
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
  // The browser pane, for pages on this computer (the project's dev server).
  // Gear's own agent asks before it opens any other site; there is no asking
  // through this server, so other sites are not opened at all.
  const { buildBrowserTools } = await import("../tools/browser");
  const { hostOf, isLocalHost } = await import("@/modules/preview/lib/agentBrowser");
  const { pictureOf } = await import("../lib/toolPictures");
  const web = buildBrowserTools({ ...ctx, openPreview: (url: string) => (app().openPreview(url), true) }, "anthropic") as Record<string, Tool>;
  for (const name of ["browser_open", "browser_read", "browser_act", "browser_screenshot", "browser_console"]) {
    const t = web[name];
    if (!t?.execute) continue;
    out[name] = {
      description: name === "browser_open" ? `${t.description} Only pages on this computer (localhost) open from here.` : (t.description ?? name),
      inputSchema: await Promise.resolve(asSchema(t.inputSchema as never).jsonSchema),
      run: async (input) => {
        const host = typeof input.url === "string" ? hostOf(input.url) : null;
        if (name === "browser_open" && input.url && (!host || !isLocalHost(host))) return { error: "Gear's browser pane only opens pages on this computer for you. Use web fetch for other sites." };
        const value = await Promise.resolve(t.execute!(input as never, { toolCallId: "gear-ide", messages: [] } as never));
        const shot = (value as { shot?: string } | null)?.shot;
        const picture = shot ? pictureOf(shot) : undefined;
        return picture ? { [PICTURE]: picture, caption: `The page at ${(value as { url?: string }).url ?? ""}` } : value;
      },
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
  out.debug_state = {
    description: "Where the program the user is debugging in Gear is paused: why, the call stack, and the local variables of the frame they are looking at. Use it when the user asks about a bug while stopped at a breakpoint.",
    inputSchema: await Promise.resolve(schema(z.object({}))),
    run: async () => {
      const s = await pausedSession();
      if (!s) return { note: "Nothing is being debugged in Gear." };
      const { entry, frame } = s;
      const st = entry.state;
      if (st.status !== "stopped" || !frame) return { session: entry.name, status: st.status, ...(st.exitCode != null ? { exitCode: st.exitCode } : {}) };
      const scopes = (await entry.session.scopes(frame.id).catch(() => [])).filter((sc) => !sc.expensive).slice(0, 3);
      const variables: Record<string, Record<string, string>> = {};
      for (const sc of scopes) {
        const vars = await entry.session.variables(sc.variablesReference).catch(() => []);
        variables[sc.name] = Object.fromEntries(vars.filter((v) => !/^(special|function|class) variables$/i.test(v.name)).slice(0, 50).map((v) => [v.name, `${v.type ? `${v.type} ` : ""}${v.value.length > 300 ? `${v.value.slice(0, 300)}…` : v.value}`]));
      }
      return {
        session: entry.name,
        stopped: st.stopDescription ?? st.stopReason,
        at: frame.path ? `${relative(frame.path, root)}:${frame.line}` : `${frame.name}:${frame.line}`,
        stack: st.frames.slice(0, 15).map((f) => `${f.name} (${f.path ? `${relative(f.path, root)}:${f.line}` : (f.sourceName ?? "?")})${f.presentationHint === "subtle" || f.presentationHint === "deemphasize" ? " [library]" : ""}`),
        variables,
      };
    },
  };
  out.debug_evaluate = {
    description: "Evaluate an expression in the frame where the user's program is paused in Gear's debugger, to look into a value (e.g. `user.address.city`, `len(items)`). It runs in the program, so avoid expressions that change state.",
    inputSchema: await Promise.resolve(schema(z.object({ expression: z.string() }))),
    run: async (input) => {
      const s = await pausedSession();
      if (!s || s.entry.state.status !== "stopped") return { error: "The program isn't paused in Gear's debugger." };
      try {
        const r = await s.entry.session.evaluate(String(input.expression ?? ""), s.frame?.id ?? null, "watch");
        return { value: r.result, ...(r.type ? { type: r.type } : {}) };
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
    },
  };
  // Android devices through adb (see modules/android).
  const device = async (serial: unknown) => {
    const adb = await import("@/modules/android/adb");
    const at = await adb.findAdb();
    if (!at) return { error: "adb wasn't found. The user can point Gear to it in Android: Devices, screen and live log." } as const;
    const list = await adb.devices(at);
    const d = typeof serial === "string" && serial ? list.find((x) => x.serial === serial) : list.find((x) => x.state === "device");
    return d ? ({ adb, at, d, list } as const) : ({ error: list.length ? `No ready device${serial ? ` ${String(serial)}` : ""}: ${list.map((x) => `${x.serial} (${x.state})`).join(", ")}` : "No Android device is connected." } as const);
  };
  const serialSchema = z.object({ serial: z.string().optional().describe("Which device; the first ready one when left out.") });
  out.android_devices = {
    description: "The Android phones, tablets and emulators adb can reach (USB or wireless debugging), with their state.",
    inputSchema: await Promise.resolve(schema(z.object({}))),
    run: async () => {
      const adb = await import("@/modules/android/adb");
      const at = await adb.findAdb();
      if (!at) return { error: "adb wasn't found. The user can point Gear to it in Android: Devices, screen and live log." };
      return { devices: await adb.devices(at) };
    },
  };
  out.android_screenshot = {
    description: "A picture of an Android device's screen, to check the app running on it.",
    inputSchema: await Promise.resolve(schema(serialSchema)),
    run: async (input) => {
      const r = await device(input.serial);
      if ("error" in r) return r;
      return { [PICTURE]: { data: await r.adb.screenshot(r.at, r.d.serial), mediaType: "image/png" }, caption: `The screen of ${r.d.model ?? r.d.serial}` };
    },
  };
  out.android_logcat = {
    description: "The recent log of an Android device (logcat), newest last: crashes, exceptions and the app's own messages. Filter by text (a tag, the package) and the lowest level.",
    inputSchema: await Promise.resolve(
      schema(
        serialSchema.extend({
          package: z.string().optional().describe("Only this app's log (e.g. com.example.app); it must be running."),
          filter: z.string().optional(),
          level: z.enum(["V", "D", "I", "W", "E"]).optional().describe("Lowest level, W by default."),
          lines: z.number().int().positive().max(1000).optional(),
        }),
      ),
    ),
    run: async (input) => {
      const r = await device(input.serial);
      if ("error" in r) return r;
      const f = typeof input.filter === "string" ? input.filter.toLowerCase() : "";
      const pkg = typeof input.package === "string" ? input.package : "";
      const pid = pkg ? await r.adb.pidOf(r.at, r.d.serial, pkg) : undefined;
      if (pkg && !pid) return { error: `${pkg} isn't running on ${r.d.model ?? r.d.serial}. Start it with android_app, then read its log.` };
      const lines = await r.adb.recentLog(r.at, r.d.serial, typeof input.lines === "number" ? input.lines : 200, typeof input.level === "string" ? input.level : "W", pid ?? undefined);
      return { device: r.d.model ?? r.d.serial, log: lines.filter((l) => !f || l.raw.toLowerCase().includes(f)).map((l) => l.raw).join("\n") };
    },
  };
  out.android_app = {
    description: "Launch, stop or restart an app on the Android device, e.g. after installing a new build.",
    inputSchema: await Promise.resolve(schema(serialSchema.extend({ package: z.string(), action: z.enum(["launch", "stop", "restart"]) }))),
    run: async (input) => {
      const r = await device(input.serial);
      if ("error" in r) return r;
      const pkg = String(input.package ?? "");
      if (input.action !== "launch") await r.adb.stopApp(r.at, r.d.serial, pkg);
      if (input.action !== "stop") await r.adb.launch(r.at, r.d.serial, pkg);
      return { done: `${input.action} ${pkg}`, device: r.d.model ?? r.d.serial };
    },
  };
  out.android_install = {
    description: "Install (or update) an .apk on the Android device.",
    inputSchema: await Promise.resolve(schema(serialSchema.extend({ apk: z.string().describe("Path to the .apk, from the project folder or absolute.") }))),
    run: async (input) => {
      const r = await device(input.serial);
      if ("error" in r) return r;
      return { result: await r.adb.install(r.at, r.d.serial, absolute(String(input.apk ?? ""), root)), device: r.d.model ?? r.d.serial };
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
        const picture = (value as Record<string, unknown> | null)?.[PICTURE] as { data: string; mediaType: string } | undefined;
        if (picture)
          return { result: { resultType: "complete", content: [{ type: "image", data: picture.data, mimeType: picture.mediaType }, { type: "text", text: String((value as { caption?: string }).caption ?? "") }] } };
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
