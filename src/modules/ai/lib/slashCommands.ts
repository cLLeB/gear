import type { UIMessage } from "@ai-sdk/react";
import { toast } from "sonner";
import { setReasoningEffort } from "@/modules/settings/store";
import { openUsage } from "../components/UsageDialog";
import { allModels, getModel, type ModelInfo, providerNeedsKey } from "../config";
import { turnsOfMessages } from "../library/chats";
import { openChatLibrary } from "../library/ChatLibrary";
import { getOrCreateChat, useChatStore } from "../store/chatStore";
import { openContext } from "./contextParts";
import { lastGroup, useCompareRuns } from "./compareRuns";
import { EFFORT_LEVELS } from "./effort";
import { originRoot } from "./sessionPlace";
import { startLoop } from "./scheduleActions";
import { dropGoal, goalPrompt, setGoal, useGoals } from "./goal";
import { customPrompt, useLibrary } from "../custom/library";
import {
  Add01Icon,
  AiMagicIcon,
  ArchiveIcon,
  BookOpen01Icon,
  BrainIcon,
  BubbleChatQuestionIcon,
  CheckListIcon,
  Flag01Icon,
  GitCompareIcon,
  Robot01Icon,
  RepeatIcon,
  Calendar03Icon,
  Coins01Icon,
  Copy01Icon,
  NotebookIcon,
  PieChartIcon,
  Plug01Icon,
  Search01Icon,
  Share01Icon,
  FolderAddIcon,
  Download01Icon,
  ClaudeIcon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import { runPrompt, useMcpStore } from "../mcp/manager";
import { usePlanStore } from "../store/planStore";

/**
 * Outcome of intercepting a slash command from the composer.
 *
 * - `"handled"`: command ran; the composer should NOT send a chat message.
 * - `"send-prompt"`: replace the user's text with `prompt` and send normally.
 * - `"later"`: like send-prompt, once `get` has the text.
 * - `"none"`: not a slash command; let the composer behave as usual.
 */
export type SlashOutcome =
  | { kind: "handled"; toast?: string }
  | { kind: "send-prompt"; prompt: string; commandName?: string; /** Gets the message instead of this chat. */ deliver?: (parts: UIMessage["parts"]) => void }
  /** Has to be fetched first; null when the user stopped it. */
  | { kind: "later"; label: string; get: () => Promise<{ prompt: string; commandName?: string } | null> }
  | { kind: "none" };

function claudeCodeDirective(request: string): string {
  return `The user wants to drive a Claude Code agent through you. Their request:

<request>
${request}
</request>

You are the orchestrator, not the implementer. Do not write the code yourself.
1. Call read_agent_output to see whether a Claude Code agent is already active in this session.
2. If none is active: turn the request into one clear, complete, self-contained prompt (state the concrete goal, relevant constraints, and what "done" looks like) and call spawn_coding_agent with it.
3. If one is active: read its latest output, then craft a precise follow-up and call send_to_agent.
Sharpen vague requests into precise engineering instructions; keep each agent prompt focused on one coherent unit of work.`;
}

const INIT_PROMPT = `Scan this workspace and write AGENTS.md at the workspace root — the instruction file coding agents (Gear, Claude Code, Codex, Gemini, Copilot) read. If AGENTS.md, CLAUDE.md or GEAR.md already exists, read it first and improve it rather than starting over. Include:

- One-paragraph project description.
- Build / test / lint / dev commands, exactly as they are run.
- Architecture overview (subsystems, data flow, key dirs).
- Conventions worth knowing (naming, patterns, gotchas).
- Paths to entry points.

Use grep/glob/list_directory/read_file to explore. Keep it under 200 lines. Use write_file or edit (both go through normal approval).`;

export type SlashCommandMeta = {
  name: string;
  invocation: string;
  label: string;
  icon: typeof SparklesIcon;
};

export const SLASH_COMMANDS: Record<string, SlashCommandMeta> = {
  init: {
    name: "init",
    invocation: "/init",
    label: "Initialize workspace",
    icon: SparklesIcon,
  },
  plan: {
    name: "plan",
    invocation: "/plan",
    label: "Plan mode, or plan something: /plan add a login page",
    icon: CheckListIcon,
  },
  "claude-code": {
    name: "claude-code",
    invocation: "/claude-code",
    label: "Delegate to Claude Code",
    icon: ClaudeIcon,
  },
  goal: { name: "goal", invocation: "/goal", label: "Keep going until it's reached: /goal all tests pass", icon: Flag01Icon },
  parallel: { name: "parallel", invocation: "/parallel", label: "Start another agent in its own copy", icon: Robot01Icon },
  loop: { name: "loop", invocation: "/loop", label: "Repeat a prompt here: /loop 10m check the build", icon: RepeatIcon },
  schedule: { name: "schedule", invocation: "/schedule", label: "Run a prompt at set times: /schedule daily at 9 …", icon: Calendar03Icon },
  new: { name: "new", invocation: "/new", label: "Start a new chat", icon: Add01Icon },
  compact: { name: "compact", invocation: "/compact", label: "Go on from a summary of this chat", icon: ArchiveIcon },
  model: { name: "model", invocation: "/model", label: "Switch model: /model haiku", icon: AiMagicIcon },
  effort: { name: "effort", invocation: "/effort", label: "How hard it thinks: /effort high", icon: BrainIcon },
  context: { name: "context", invocation: "/context", label: "What fills the AI's memory in this chat", icon: PieChartIcon },
  compare: { name: "compare", invocation: "/compare", label: "Give a task to several models and take the best", icon: GitCompareIcon },
  style: { name: "style", invocation: "/style", label: "How it answers: brief, explaining, teaching or your own", icon: AiMagicIcon },
  btw: { name: "btw", invocation: "/btw", label: "Ask something on the side: /btw what does that flag do?", icon: BubbleChatQuestionIcon },
  recap: { name: "recap", invocation: "/recap", label: "Where this chat stands", icon: ArchiveIcon },
  share: { name: "share", invocation: "/share", label: "Share this chat as a secret gist", icon: Share01Icon },
  install: { name: "install", invocation: "/install", label: "Add skills, commands and agents from GitHub: /install owner/repo", icon: Download01Icon },
  "add-dir": { name: "add-dir", invocation: "/add-dir", label: "Let the AI work in another folder too: /add-dir ../api", icon: FolderAddIcon },
  usage: { name: "usage", invocation: "/usage", label: "Usage and monthly limit", icon: Coins01Icon },
  chats: { name: "chats", invocation: "/chats", label: "Search all chats", icon: Search01Icon },
  copy: { name: "copy", invocation: "/copy", label: "Copy the last reply", icon: Copy01Icon },
  memory: { name: "memory", invocation: "/memory", label: "Edit what Gear remembers", icon: NotebookIcon },
  search: { name: "search", invocation: "/search", label: "How the AI searches your project: by words or by meaning", icon: Search01Icon },
  docs: { name: "docs", invocation: "/docs", label: "Documentation the AI can use", icon: BookOpen01Icon },
  mcp: { name: "mcp", invocation: "/mcp", label: "MCP servers", icon: Plug01Icon },
};

export const Gear_CMD_RE =
  /^<Gear-command\s+name="([a-z0-9-]+)"(?:\s+state="([a-z]+)")?\s*\/>(?:\n+|$)/;

/** The model a few typed words mean: exact id first, then the newest whose name has them all. */
export function matchModel(query: string, models: readonly ModelInfo[] = allModels(), hasKey: (p: ModelInfo["provider"]) => boolean = keyed): ModelInfo | null {
  const words = query.toLowerCase().split(/[\s-]+/).filter(Boolean);
  const usable = models.filter((m) => hasKey(m.provider));
  return (
    usable.find((m) => m.id.toLowerCase() === query.toLowerCase()) ??
    usable.filter((m) => words.every((w) => `${m.id} ${m.label} ${m.provider}`.toLowerCase().includes(w))).sort((a, b) => (b.release ?? "").localeCompare(a.release ?? ""))[0] ??
    null
  );
}
const keyed = (p: ModelInfo["provider"]) => !providerNeedsKey(p) || !!useChatStore.getState().apiKeys[p];

async function startParallel(task: string, parts: UIMessage["parts"]): Promise<void> {
  const { startRun, titleFrom } = await import("./startRun");
  const title = titleFrom(task);
  if (await startRun({ parts, title, copy: true })) toast.success("An agent is on it", { description: `${title} · follow it from the robot button at the top of the chat.` });
}

async function runCompact(focus: string): Promise<void> {
  const t = toast.loading("Summarising this chat…");
  try {
    const problem = await import("./compactChat").then((m) => m.compactChat(focus));
    if (problem) toast.info(problem, { id: t });
    else toast.success("Continuing from a summary", { id: t, description: "The full chat is still in your chat list." });
  } catch (e) {
    toast.error("Couldn't summarise this chat", { id: t, description: e instanceof Error ? e.message : String(e) });
  }
}

export function wrapWithCommandMarker(prompt: string, name: string): string {
  return `<Gear-command name="${name}" />\n\n${prompt}`;
}

export function tryRunSlashCommand(input: string): SlashOutcome {
  const trimmed = input.trim();
  const lead = trimmed[0];
  if (lead !== "/" && lead !== "#") return { kind: "none" };
  const [head, ...rest] = trimmed.slice(1).split(/\s+/);
  if (lead === "#" && !SLASH_COMMANDS[head]) return { kind: "none" };
  const tail = rest.join(" ").trim();

  switch (head) {
    case "plan": {
      const store = usePlanStore.getState();
      if (tail === "off" || tail === "exit") {
        store.disable();
        return { kind: "handled", toast: "Plan mode off" };
      }
      // "/plan add a login page": plans that.
      if (tail && tail !== "on") {
        store.enable();
        return { kind: "send-prompt", prompt: tail, commandName: "plan" };
      }
      store.toggle();
      const nowActive = usePlanStore.getState().active;
      return {
        kind: "handled",
        toast: nowActive ? "Plan mode on" : "Plan mode off",
      };
    }
    case "init": {
      return {
        kind: "send-prompt",
        prompt: INIT_PROMPT,
        commandName: "init",
      };
    }
    case "claude-code": {
      if (!tail) {
        return { kind: "handled", toast: "Usage: /claude-code <request>" };
      }
      return {
        kind: "send-prompt",
        prompt: claudeCodeDirective(tail),
        commandName: "claude-code",
      };
    }
    case "parallel":
    case "bg": {
      if (!tail) return { kind: "handled", toast: "Usage: /parallel <task>. The agent works in its own copy of the project." };
      const task = trimmed.slice(1 + head.length).trim();
      return { kind: "send-prompt", prompt: task, deliver: (parts) => void startParallel(task, parts) };
    }
    case "goal": {
      const id = useChatStore.getState().activeSessionId;
      if (!id) return { kind: "handled" };
      const goal = trimmed.slice(1 + head.length).trim();
      if (!goal || /^(clear|off|stop)$/i.test(goal)) {
        const had = useGoals.getState().goals[id];
        dropGoal(id);
        return { kind: "handled", toast: had ? "Goal dropped" : "Usage: /goal <what has to be true at the end, e.g. all tests pass>" };
      }
      setGoal(id, goal);
      return { kind: "send-prompt", prompt: goalPrompt(goal), commandName: "goal" };
    }
    case "loop":
      return { kind: "handled", toast: startLoop(trimmed.slice(1 + head.length).trim()) };
    case "schedule": {
      const what = trimmed.slice(1 + head.length).trim();
      void import("./scheduleActions").then((m) => (what ? m.newSchedule(what) : m.showSchedules()));
      return { kind: "handled" };
    }
    case "new":
    case "clear":
      useChatStore.getState().newSession();
      return { kind: "handled" };
    case "compact":
      void runCompact(tail);
      return { kind: "handled" };
    case "model": {
      const m = tail ? matchModel(tail) : null;
      if (!m) return { kind: "handled", toast: tail ? `No model matches "${tail}"` : `Using ${getModel(useChatStore.getState().selectedModelId).label}. Switch with /model <name>` };
      useChatStore.getState().setSelectedModelId(m.id);
      return { kind: "handled", toast: `Now using ${m.label}` };
    }
    case "effort": {
      const level = EFFORT_LEVELS.find((l) => l === tail.toLowerCase());
      if (!level) return { kind: "handled", toast: `Effort can be ${EFFORT_LEVELS.join(", ")}` };
      void setReasoningEffort(level);
      return { kind: "handled", toast: `Effort: ${level}` };
    }
    case "context": {
      const id = useChatStore.getState().activeSessionId;
      if (id) openContext(id);
      return { kind: "handled" };
    }
    case "compare": {
      const task = trimmed.slice(1 + head.length).trim();
      if (task) return { kind: "send-prompt", prompt: task, deliver: (parts) => useCompareRuns.setState({ ask: { parts, task }, group: null }) };
      const group = lastGroup();
      if (!group) return { kind: "handled", toast: "Usage: /compare <task>. Several models work on it, and you take the best." };
      useCompareRuns.setState({ ask: null, group });
      return { kind: "handled" };
    }
    case "style":
    case "output-style":
      void import("./styles").then((m) => m.chooseStyle(tail));
      return { kind: "handled" };
    case "btw":
    case "aside": {
      const q = trimmed.slice(1 + head.length).trim();
      if (!q) return { kind: "handled", toast: "Usage: /btw <question>. It isn't added to the chat." };
      void import("./aside").then((m) => m.askAside(q));
      return { kind: "handled" };
    }
    case "install":
      void import("../custom/install").then((m) => m.installSkills(trimmed.slice(1 + head.length)));
      return { kind: "handled" };
    case "add-dir":
      void import("./extraDirs").then((m) => m.addDir(trimmed.slice(1 + head.length), originRoot(useChatStore.getState().activeSessionId)));
      return { kind: "handled" };
    case "share":
      void import("./shareChat").then((m) => m.shareChat());
      return { kind: "handled" };
    case "recap":
      void import("./aside").then((m) => m.recap());
      return { kind: "handled" };
    case "usage":
    case "cost":
      openUsage();
      return { kind: "handled" };
    case "chats":
    case "resume":
      openChatLibrary();
      return { kind: "handled" };
    case "copy": {
      const id = useChatStore.getState().activeSessionId;
      const last = id ? turnsOfMessages(getOrCreateChat(id).messages).filter((t) => t.who === "ai").pop() : undefined;
      if (!last) return { kind: "handled", toast: "No reply to copy yet" };
      void navigator.clipboard.writeText(last.text);
      return { kind: "handled", toast: "Copied the last reply" };
    }
    case "memory":
      void import("../mcp/actions").then((m) => m.showMemory());
      return { kind: "handled" };
    case "search":
      void import("../search/actions").then((m) => m.chooseSearch());
      return { kind: "handled" };
    case "docs":
      void import("../search/actions").then((m) => m.showDocs());
      return { kind: "handled" };
    case "mcp":
      void import("../mcp/actions").then((m) => m.showMcpServers());
      return { kind: "handled" };
    default: {
      // The user's own commands and skills (.claude/commands, skills, …).
      const custom = lead === "/" ? useLibrary.getState().commands.find((c) => c.forUser && c.name === head) : undefined;
      const server = lead === "/" && !custom ? useMcpStore.getState().prompts.find((p) => p.command === head) : undefined;
      if (server)
        return {
          kind: "later",
          label: `Getting /${head} from ${server.server}…`,
          get: async () => {
            const text = await runPrompt(server, trimmed.slice(1 + head.length).trim());
            return text === null ? null : { prompt: `<snippet name="${head}">\n${text}\n</snippet>\n\n${tail || `Follow the ${head} instructions.`}`, commandName: head };
          },
        };
      if (!custom) return { kind: "none" };
      // Quotes and line breaks in the arguments are kept as typed.
      return { kind: "send-prompt", prompt: customPrompt(custom, trimmed.slice(1 + head.length).trim()), commandName: custom.name };
    }
  }
}
