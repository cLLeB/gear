// A real terminal for the agent, for what a one-off command can't do: REPLs,
// debuggers, installers that ask questions. The tab is open in front of the
// user, who can type in it too.

import { tool } from "ai";
import { z } from "zod";
import { app } from "@/app/appBridge";
import { whenSessionReady, writeToSession } from "@/modules/terminal/lib/useTerminalSession";
import { redactSensitive } from "../lib/redact";
import { checkShellCommand } from "../lib/security";
import { asksFirst, type ToolContext } from "./context";

const KEYS: Record<string, string> = {
  enter: "\r",
  tab: "\t",
  escape: "\x1b",
  backspace: "\x7f",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  space: " ",
  pageup: "\x1b[5~",
  pagedown: "\x1b[6~",
  home: "\x1b[H",
  end: "\x1b[F",
};

/** The bytes of a key by name: enter, up, ctrl+c. */
export function keyBytes(name: string): string | null {
  const k = name.trim().toLowerCase();
  const ctrl = /^ctrl\+([a-z])$/.exec(k);
  if (ctrl) return String.fromCharCode(ctrl[1].charCodeAt(0) - 96);
  return KEYS[k] ?? (k.length === 1 ? k : null);
}

/** Terminals each chat opened. */
const mine = new Map<string, Set<number>>();

const tail = (text: string | null, lines: number) =>
  redactSensitive(
    (text ?? "")
      .replace(/\s+$/, "")
      .split("\n")
      .slice(-lines)
      .join("\n"),
  );

export function buildInteractiveTools(ctx: ToolContext) {
  const ours = () => mine.get(ctx.getSessionId() ?? "-") ?? new Set<number>();
  const pick = (id: number | undefined): number | string => {
    if (id !== undefined) return ours().has(id) ? id : `terminal ${id} isn't one you opened`;
    if (ctx.isActiveTerminalPrivate()) return "the active terminal is in Privacy mode";
    return app().activeTerminalLeaf() ?? "no terminal is in front; open one with terminal_open";
  };
  /** The screen once it has been still for a moment. */
  const settle = async (id: number, secs: number, until?: string): Promise<string> => {
    const end = Date.now() + secs * 1000;
    let last = ctx.readAgentOutput(id) ?? "";
    let still = 0;
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, 200));
      const now = ctx.readAgentOutput(id) ?? "";
      if (until && now.includes(until)) break;
      still = now === last ? still + 1 : 0;
      last = now;
      if (!until && still >= 4) break;
    }
    return ctx.readAgentOutput(id) ?? "";
  };
  return {
    terminal_open: tool({
      description:
        "Open a terminal tab you can interact with, optionally running a command in it. Only for programs that need input while they run (python, node, psql, gdb, an installer that asks questions). For everything else use bash_run or bash_background. Returns its id and screen.",
      inputSchema: z.object({ command: z.string().optional(), wait_for: z.string().optional().describe("Text that shows it is ready, e.g. '>>> '.") }),
      needsApproval: asksFirst("terminal_open", ctx),
      execute: async ({ command, wait_for }) => {
        if (command) {
          const safety = checkShellCommand(command);
          if (!safety.ok) return { error: safety.reason };
          if (/[\r\n]/.test(command)) return { error: "the command must be one line" };
        }
        const [id] = app().openTerminalLayout({ kind: "leaf", id: 0, cwd: ctx.getCwd() ?? undefined }, `AI · ${command?.slice(0, 24) || "terminal"}`);
        if (id === undefined) return { error: "the terminal could not be opened" };
        const key = ctx.getSessionId() ?? "-";
        mine.set(key, (mine.get(key) ?? new Set()).add(id));
        await whenSessionReady(id);
        if (command) writeToSession(id, `${command}\r`);
        return { id, screen: tail(await settle(id, command ? 12 : 3, wait_for), 60) };
      },
    }),
    terminal_send: tool({
      description:
        "Type into a terminal you opened (`id`), or into the user's terminal in front when you leave the id out. Send text, then keys. Returns the screen once it is still. Never type passwords or tokens; ask the user to.",
      inputSchema: z.object({
        id: z.number().int().optional(),
        text: z.string().optional(),
        keys: z.array(z.string()).max(40).optional().describe("Keys after the text: enter, tab, escape, up, down, left, right, space, backspace, ctrl+c, ctrl+d. Default: enter when there is text."),
        wait_for: z.string().optional().describe("Text to wait for, up to 60 seconds."),
      }),
      needsApproval: asksFirst("terminal_send", ctx),
      execute: async ({ id, text, keys, wait_for }) => {
        const leaf = pick(id);
        if (typeof leaf === "string") return { error: leaf };
        if (text) {
          const safety = checkShellCommand(text);
          if (!safety.ok) return { error: safety.reason };
          // biome-ignore lint/suspicious/noControlCharactersInRegex: they would act as keys
          if (/[\x00-\x08\x0b-\x1f\x7f]/.test(text.replace(/\r\n/g, "\n"))) return { error: "use keys for control characters" };
        }
        const bytes = (keys ?? (text ? ["enter"] : [])).map((k) => ({ k, b: keyBytes(k) }));
        const unknown = bytes.find((x) => x.b === null);
        if (unknown) return { error: `unknown key "${unknown.k}"` };
        if (!text && !bytes.length) return { error: "give text or keys" };
        // Several lines go in as one paste, so a shell doesn't run each as it comes.
        const body = text ? (text.includes("\n") ? `\x1b[200~${text.replace(/\r?\n/g, "\r")}\x1b[201~` : text) : "";
        if (body && !writeToSession(leaf, body)) return { error: "that terminal has closed" };
        for (const { b } of bytes) {
          await new Promise((r) => setTimeout(r, 40));
          if (!writeToSession(leaf, b as string)) return { error: "that terminal has closed" };
        }
        return { screen: tail(await settle(leaf, wait_for ? 60 : 10, wait_for), 60) };
      },
    }),
    terminal_read: tool({
      description: "The screen of a terminal you opened. For the user's own terminal use get_terminal_output.",
      inputSchema: z.object({ id: z.number().int(), lines: z.number().int().min(1).max(400).optional() }),
      execute: async ({ id, lines }) => {
        const leaf = pick(id);
        if (typeof leaf === "string") return { error: leaf };
        const text = ctx.readAgentOutput(leaf);
        return text === null ? { error: "that terminal has closed" } : { screen: tail(text, lines ?? 80) };
      },
    }),
  } as const;
}
