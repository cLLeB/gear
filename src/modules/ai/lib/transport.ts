import type { UIMessage } from "@ai-sdk/react";
import { type ModelId } from "../config";
import { runAgentStream, type AgentUsageDelta } from "./agent";
import type { ProviderKeys } from "./keyring";
import { formatAiError } from "./errors";
import { allowExtraDirs, extraDirsOf } from "./extraDirs";
import { markSteering } from "../store/queueStore";
import { runHooks } from "./hooks";
import { forgetFileRules, loadFileRules, rulesToOpen } from "./fileRules";
import { autoNotes, notesFile } from "./memory";
import { native } from "./native";
import type { ToolContext } from "../tools/tools";

const RULES_MAX_BYTES = 32 * 1024;
type MemoryCacheEntry = { content: string | null; at: number };
const projectMemoryCache = new Map<string, MemoryCacheEntry>();

/** Instruction files agents read, in the order they're shown to the model. */
export const RULE_FILES = ["AGENTS.md", "CLAUDE.md", "GEAR.md", ".github/copilot-instructions.md"];

async function readTextFile(path: string): Promise<string | null> {
  try {
    const r = await native.readFile(path);
    return r.kind === "text" ? r.content : null;
  } catch {
    return null;
  }
}

/**
 * Combines the project's instruction files (AGENTS.md, CLAUDE.md, GEAR.md,
 * Copilot instructions) and the user's own ~/.gear/AGENTS.md. Files that only
 * point at another one ("@AGENTS.md") or repeat it are skipped.
 */
export function combineRules(files: { name: string; content: string | null }[], cap = RULES_MAX_BYTES): string | null {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const f of files) {
    const text = f.content?.trim();
    if (!text) continue;
    if (/^(@\S+\s*)+$/.test(text)) continue;
    const key = text.replace(/\s+/g, " ");
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(`### ${f.name}\n${text}`);
  }
  if (!parts.length) return null;
  const all = parts.join("\n\n");
  return all.length > cap ? `${all.slice(0, cap)}\n[…truncated]` : all;
}

/** Read the rule files again on the next message (one was just changed). */
export function forgetCachedRules(): void {
  forgetFileRules();
  projectMemoryCache.clear();
}

async function readProjectRules(workspaceRoot: string | null): Promise<string | null> {
  const extra = extraDirsOf(workspaceRoot);
  const key = [workspaceRoot ?? "", ...extra].join("|");
  const cached = projectMemoryCache.get(key);
  if (cached && Date.now() - cached.at < 30_000) return cached.content;
  const root = workspaceRoot?.replace(/[\\/]+$/, "");
  const home = await import("@tauri-apps/api/path").then((m) => m.homeDir()).catch(() => "");
  const files = [
    ...(root ? await Promise.all(RULE_FILES.map(async (name) => ({ name, content: await readTextFile(`${root}/${name}`) }))) : []),
    { name: "~/.gear/AGENTS.md (your personal rules)", content: home ? await readTextFile(`${home.replace(/[\\/]+$/, "")}/.gear/AGENTS.md`) : null },
  ];
  for (const dir of extra) files.push(...(await Promise.all(RULE_FILES.map(async (name) => ({ name: `${dir}/${name} (for that folder)`, content: await readTextFile(`${dir}/${name}`) })))));
  const own = await loadFileRules(root ?? null);
  files.push(...own.filter((r) => r.always).map((r) => ({ name: r.path, content: r.body })), { name: "More rules", content: rulesToOpen(own) || null });
  if (root && home && autoNotes()) {
    const notes = (await readTextFile(notesFile(home, root)))?.split("\n").filter((l) => l.startsWith("- ")).join("\n");
    if (notes) files.push({ name: "Your own notes from earlier chats about this project (they may be out of date)", content: notes.slice(-12_000) });
  }
  const content = combineRules(files);
  projectMemoryCache.set(key, { content, at: Date.now() });
  return content;
}

type LiveSnapshot = {
  cwd: string | null;
  terminalPrivate: boolean;
  workspaceRoot: string | null;
  activeFile: string | null;
  note?: string;
};

type Deps = {
  getKeys: () => ProviderKeys;
  toolContext: ToolContext;
  getModelId: () => ModelId;
  getCustomInstructions: () => string;
  getAgentPersona: () => { name: string; instructions: string; readOnly?: boolean } | null;
  getLive: () => LiveSnapshot;
  getLmstudioBaseURL?: () => string | undefined;
  getLmstudioModelId?: () => string | undefined;
  getMlxBaseURL?: () => string | undefined;
  getMlxModelId?: () => string | undefined;
  getOllamaBaseURL?: () => string | undefined;
  getOllamaModelId?: () => string | undefined;
  getOpenaiCompatibleBaseURL?: () => string | undefined;
  getOpenaiCompatibleModelId?: () => string | undefined;
  getOpenaiCompatibleContextLimit?: () => number | undefined;
  getOpenrouterModelId?: () => string | undefined;
  onStep?: (step: string | null) => void;
  onUsage?: (delta: AgentUsageDelta) => void;
  onCompact?: (info: { droppedCount: number }) => void;
  onFinishMeta?: (info: { hitStepCap: boolean; finishReason: string }) => void;
  getPlanMode?: () => boolean;
};

type SendOptions = {
  messages: UIMessage[];
  abortSignal?: AbortSignal;
  [k: string]: unknown;
};

export function createContextAwareTransport(deps: Deps) {
  const run = async (options: SendOptions) => {
    const live = deps.getLive();
    await allowExtraDirs(live.workspaceRoot);
    const projectMemory = await readProjectRules(live.workspaceRoot);
    await hearHooks(options.messages, { root: live.workspaceRoot, sessionId: deps.toolContext.getSessionId(), cwd: live.cwd });
    const envBlock = formatEnvBlock(live);
    const marked = withHookNotes(markSteering(options.messages));
    const messagesForRun = envBlock
      ? injectEnvIntoLastUser(marked, envBlock)
      : marked;
    const result = await runAgentStream({
      keys: deps.getKeys(),
      modelId: deps.getModelId(),
      customInstructions: deps.getCustomInstructions(),
      agentPersona: deps.getAgentPersona(),
      toolContext: deps.toolContext,
      onStep: deps.onStep,
      onUsage: deps.onUsage,
      onCompact: deps.onCompact,
      onFinishMeta: deps.onFinishMeta,
      lmstudioBaseURL: deps.getLmstudioBaseURL?.(),
      lmstudioModelId: deps.getLmstudioModelId?.(),
      mlxBaseURL: deps.getMlxBaseURL?.(),
      mlxModelId: deps.getMlxModelId?.(),
      ollamaBaseURL: deps.getOllamaBaseURL?.(),
      ollamaModelId: deps.getOllamaModelId?.(),
      openaiCompatibleBaseURL: deps.getOpenaiCompatibleBaseURL?.(),
      openaiCompatibleModelId: deps.getOpenaiCompatibleModelId?.(),
      openaiCompatibleContextLimit: deps.getOpenaiCompatibleContextLimit?.(),
      openrouterModelId: deps.getOpenrouterModelId?.(),
      planMode: deps.getPlanMode?.(),
      projectMemory,
      uiMessages: messagesForRun,
      abortSignal: options.abortSignal,
    });
    return result.toUIMessageStream({
      originalMessages: options.messages,
      onError: formatAiError,
    });
  };

  return {
    sendMessages: run,
    async reconnectToStream(): Promise<null> {
      return null;
    },
  };
}

/** What hooks added to a message: the model sees it, the chat doesn't. */
const hookNotes = new Map<string, string>();
const begun = new Set<string>();

/** Runs the hooks for a new message once; throws when one of them blocks it. */
export async function hearHooks(messages: readonly UIMessage[], where: { root: string | null; sessionId: string | null; cwd: string | null }): Promise<void> {
  const last = messages[messages.length - 1];
  if (last?.role !== "user" || hookNotes.has(last.id)) return;
  const notes: string[] = [];
  const key = where.sessionId ?? "";
  if (!begun.has(key)) {
    begun.add(key);
    const source = messages.some((m) => m.role === "assistant") ? "resume" : "startup";
    notes.push(...(await runHooks("SessionStart", [source], { source }, where)).context);
  }
  const prompt = last.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
  const h = await runHooks("UserPromptSubmit", [], { prompt }, where);
  if (h.block || h.halt) throw new Error(`A hook stopped this message: ${h.block ?? h.halt}`);
  hookNotes.set(last.id, [...notes, ...h.context].join("\n\n"));
}

function withHookNotes(messages: UIMessage[]): UIMessage[] {
  return messages.map((m) => (hookNotes.get(m.id) ? { ...m, parts: [...m.parts, { type: "text" as const, text: `<note from="the user's hooks">\n${hookNotes.get(m.id)}\n</note>` }] } : m));
}

function injectEnvIntoLastUser(
  messages: UIMessage[],
  envBlock: string,
): UIMessage[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const parts = m.parts as ReadonlyArray<{ type: string; text?: string }>;
    let textIdx = -1;
    for (let j = 0; j < parts.length; j++) {
      if (parts[j].type === "text") {
        textIdx = j;
        break;
      }
    }
    const nextParts =
      textIdx === -1
        ? [{ type: "text", text: envBlock }, ...parts]
        : parts.map((p, idx) =>
            idx === textIdx
              ? { ...p, text: `${envBlock}\n\n${p.text ?? ""}` }
              : p,
          );
    const out = messages.slice();
    out[i] = { ...m, parts: nextParts } as UIMessage;
    return out;
  }
  return messages;
}

function formatEnvBlock(live: LiveSnapshot): string | null {
  const lines: string[] = [];
  if (live.workspaceRoot) lines.push(`workspace_root: ${live.workspaceRoot}`);
  const extra = extraDirsOf(live.workspaceRoot);
  if (extra.length) lines.push(`extra_folders: ${extra.join(", ")} (part of the user's work too; pass them as the path to grep, glob and list_directory)`);
  if (live.cwd) lines.push(`active_terminal_cwd: ${live.cwd}`);
  if (live.activeFile) lines.push(`active_file: ${live.activeFile}`);
  if (live.terminalPrivate) lines.push("active_terminal_mode: private");
  if (live.note) lines.push(live.note);
  if (lines.length === 0) return null;
  return `<env>\n${lines.join("\n")}\n</env>`;
}

export const CONTEXT_BLOCK_RE =
  /^<terminal-context[^>]*>[\s\S]*?<\/terminal-context>\n*/;

export function stripContextBlock(text: string): string {
  return text.replace(CONTEXT_BLOCK_RE, "");
}
