import {
  convertToModelMessages,
  pruneMessages,
  stepCountIs,
  streamText,
  type LanguageModel,
  type ToolSet,
  type UIMessage,
} from "ai";
import {
  DEFAULT_MODEL_ID,
  getModel,
  getModelContextLimit,
  LMSTUDIO_DEFAULT_BASE_URL,
  MLX_DEFAULT_BASE_URL,
  modelKeepsReasoning,
  OLLAMA_DEFAULT_BASE_URL,
  providerNeedsKey,
  selectSystemPrompt,
  type ModelId,
  type ProviderId,
} from "../config";
import { invoke } from "@tauri-apps/api/core";
import { getLaunchDir } from "@/lib/launchDir";
import { buildTools, resolvePath, type ToolContext } from "../tools/tools";
import { READ_ONLY_NOTE, readOnlyTools } from "./agentProfile";
import { guardTools, isHalted, takeHalt } from "./guard";
import { originOf } from "./isolated";
import { loadAgentSettings, mentionWaiting } from "./hooks";
import { compactModelMessagesDetailed } from "./compact";
import type { ProviderKeys } from "./keyring";
import { prepareAgentPrompt } from "./prompt";
import { createProxyFetch, proxyFetch } from "./proxyFetch";
import { mcpInstructions, mcpTools } from "../mcp/manager";
import { buildImageTools } from "../tools/image";
import { buildBrowserTools } from "../tools/browser";
import { buildWebFetchTool, buildWebSearchTool } from "../tools/web";
import { loadLibrary, skillsPrompt } from "../custom/library";
import { stylePrompt } from "./styles";
import { buildSkillTools } from "../tools/skill";
import { fallbackFor, overrideOptions, withFallback } from "./fallback";
import { toast } from "sonner";
import { noteSent } from "./contextParts";
import { hasQueued } from "../store/queueStore";
import { effortProviderOptions } from "./effort";
import { modelSummarizer, summarizeIfNeeded } from "./summarize";
import { usePreferencesStore } from "@/modules/settings/preferences";

const localProxyFetch = createProxyFetch({ allowPrivateNetwork: true });

const TOOL_LABELS: Record<string, (input: Record<string, unknown>) => string> =
  {
    read_file: (i) => `Reading ${shortPath(i.path)}`,
    list_directory: (i) => `Listing ${shortPath(i.path)}`,
    grep: (i) => `Grepping ${ellipsize(String(i.pattern ?? ""), 40)}`,
    glob: (i) => `Globbing ${ellipsize(String(i.pattern ?? ""), 40)}`,
    search_code: (i) => `Looking for ${ellipsize(String(i.query ?? ""), 50)}`,
    search_docs: (i) => `Looking in the ${String(i.docs ?? "")} docs`,
    edit: (i) => `Editing ${shortPath(i.path)}`,
    multi_edit: (i) => `Editing ${shortPath(i.path)}`,
    write_file: (i) => `Writing ${shortPath(i.path)}`,
    create_directory: (i) => `Creating ${shortPath(i.path)}`,
    move_path: (i) => `Moving ${shortPath(i.from)}`,
    copy_path: (i) => `Copying ${shortPath(i.from)}`,
    delete_path: (i) => `Deleting ${shortPath(i.path)}`,
    read_notebook: (i) => `Reading ${shortPath(i.path)}`,
    edit_notebook: (i) => `Editing ${shortPath(i.path)}`,
    terminal_open: (i) => (i.command ? `Starting ${ellipsize(String(i.command), 50)}` : "Opening a terminal"),
    terminal_send: () => "Typing in the terminal",
    terminal_read: () => "Reading the terminal",
    diagnostics: (i) => (i.path ? `Checking ${shortPath(i.path)} for errors` : "Checking for errors"),
    code_lookup: (i) => `Looking up ${ellipsize(String(i.symbol ?? shortPath(i.path)), 40)}`,
    rename_symbol: (i) => `Renaming ${ellipsize(String(i.symbol ?? ""), 40)}`,
    bash_run: (i) => `Running ${ellipsize(String(i.command ?? ""), 60)}`,
    bash_background: (i) =>
      `Spawning ${ellipsize(String(i.command ?? ""), 60)}`,
    bash_logs: () => `Reading logs`,
    bash_list: () => `Listing background processes`,
    bash_kill: () => `Stopping background process`,
    suggest_command: (i) =>
      `Suggesting ${ellipsize(String(i.command ?? ""), 60)}`,
    todo_write: (i) =>
      `Updating plan (${Array.isArray(i.todos) ? i.todos.length : 0} items)`,
    run_subagent: (i) => `Spawning ${String(i.type ?? "subagent")} subagent`,
    use_skill: (i) => `Loading the ${String(i.name ?? "")} skill`,
    browser_open: (i) => (i.url ? `Opening ${ellipsize(String(i.url).replace(/^https?:\/\//, ""), 60)}` : "Moving in the browser"),
    browser_read: () => "Reading the page",
    browser_act: (i) => `${String(i.action ?? "Acting")} in the browser`,
    browser_screenshot: () => "Looking at the page",
    browser_console: () => "Checking the page for errors",
    read_mcp_resource: (i) => `Reading ${ellipsize(String(i.uri ?? ""), 60)}`,
    remember: () => "Remembering that",
    generate_image: () => "Drawing a picture",
    ask_user: () => "Waiting for your answer",
    present_plan: () => "Waiting for you to look at the plan",
    web_fetch: (i) => `Reading ${ellipsize(String(i.url ?? "").replace(/^https?:\/\//, ""), 60)}`,
    web_search: (i) => `Searching the web for ${ellipsize(String(i.query ?? ""), 50)}`,
  };

function shortPath(p: unknown): string {
  if (typeof p !== "string") return "";
  const i = p.lastIndexOf("/");
  return i === -1 ? p : p.slice(i + 1);
}

function ellipsize(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export type BuildModelOptions = {
  modelIdOverride?: string;
  lmstudioBaseURL?: string;
  mlxBaseURL?: string;
  ollamaBaseURL?: string;
  openaiCompatibleBaseURL?: string;
};

const modelCache = new Map<string, LanguageModel>();

// Cloud providers go through the backend's HTTP proxy too: the webview's CORS
// rules block some of them (Anthropic needs a browser-only opt-in header the
// SDK doesn't send), and a proxy keeps every provider on one network path.
export async function buildLanguageModel(
  provider: ProviderId,
  keys: ProviderKeys,
  resolvedModelId: string,
  options: BuildModelOptions = {},
): Promise<LanguageModel> {
  if (providerNeedsKey(provider) && !keys[provider]) {
    throw new Error(
      `No API key configured for ${provider}. Open Settings → AI to add one.`,
    );
  }
  const key = keys[provider] ?? "";
  const lmstudioURL = options.lmstudioBaseURL ?? LMSTUDIO_DEFAULT_BASE_URL;
  const mlxURL = options.mlxBaseURL ?? MLX_DEFAULT_BASE_URL;
  const ollamaURL = options.ollamaBaseURL ?? OLLAMA_DEFAULT_BASE_URL;
  const compatURL = options.openaiCompatibleBaseURL ?? "";
  const cacheKey = `${provider} ${key} ${resolvedModelId} ${lmstudioURL} ${mlxURL} ${ollamaURL} ${compatURL}`;
  const hit = modelCache.get(cacheKey);
  if (hit) return hit;

  let built: LanguageModel;
  switch (provider) {
    case "openai": {
      const { createOpenAI } = await import("@ai-sdk/openai");
      built = createOpenAI({ apiKey: key, fetch: proxyFetch })(resolvedModelId);
      break;
    }
    case "anthropic": {
      const { createAnthropic } = await import("@ai-sdk/anthropic");
      built = createAnthropic({ apiKey: key, fetch: proxyFetch })(resolvedModelId);
      break;
    }
    case "google": {
      const { createGoogleGenerativeAI } = await import("@ai-sdk/google");
      built = createGoogleGenerativeAI({ apiKey: key, fetch: proxyFetch })(resolvedModelId);
      break;
    }
    case "xai": {
      const { createXai } = await import("@ai-sdk/xai");
      built = createXai({ apiKey: key, fetch: proxyFetch })(resolvedModelId);
      break;
    }
    case "cerebras": {
      const { createCerebras } = await import("@ai-sdk/cerebras");
      built = createCerebras({ apiKey: key, fetch: proxyFetch })(resolvedModelId);
      break;
    }
    case "deepseek": {
      const { createOpenAICompatible } =
        await import("@ai-sdk/openai-compatible");
      built = createOpenAICompatible({
        name: "deepseek",
        baseURL: "https://api.deepseek.com",
        apiKey: key,
        fetch: proxyFetch,
      })(resolvedModelId);
      break;
    }
    case "mistral": {
      const { createOpenAICompatible } =
        await import("@ai-sdk/openai-compatible");
      built = createOpenAICompatible({
        name: "mistral",
        baseURL: "https://api.mistral.ai/v1",
        apiKey: key,
        fetch: proxyFetch,
      })(resolvedModelId);
      break;
    }
    case "groq": {
      const { createGroq } = await import("@ai-sdk/groq");
      built = createGroq({ apiKey: key, fetch: proxyFetch })(resolvedModelId);
      break;
    }
    case "openrouter": {
      const { createOpenAICompatible } =
        await import("@ai-sdk/openai-compatible");
      built = createOpenAICompatible({
        name: "openrouter",
        baseURL: "https://openrouter.ai/api/v1",
        apiKey: key,
        fetch: proxyFetch,
        headers: {
          "HTTP-Referer": "https://Gear.ai",
          "X-Title": "Gear",
        },
      })(resolvedModelId);
      break;
    }
    case "openai-compatible": {
      if (!compatURL) {
        throw new Error(
          "OpenAI-compatible provider has no base URL. Set it in Settings → Models.",
        );
      }
      const { createOpenAICompatible } =
        await import("@ai-sdk/openai-compatible");
      built = createOpenAICompatible({
        name: "openai-compatible",
        baseURL: compatURL,
        apiKey: key || undefined,
        fetch: localProxyFetch,
      })(resolvedModelId);
      break;
    }
    case "lmstudio": {
      const { createOpenAICompatible } =
        await import("@ai-sdk/openai-compatible");
      built = createOpenAICompatible({
        name: "lmstudio",
        baseURL: lmstudioURL,
        fetch: localProxyFetch,
      })(resolvedModelId);
      break;
    }
    case "mlx": {
      const { createOpenAICompatible } =
        await import("@ai-sdk/openai-compatible");
      built = createOpenAICompatible({
        name: "mlx",
        baseURL: mlxURL,
        fetch: localProxyFetch,
      })(resolvedModelId);
      break;
    }
    case "ollama": {
      const { createOpenAICompatible } =
        await import("@ai-sdk/openai-compatible");
      built = createOpenAICompatible({
        name: "ollama",
        baseURL: ollamaURL,
        fetch: localProxyFetch,
      })(resolvedModelId);
      break;
    }
    default: {
      const _exhaustive: never = provider;
      throw new Error(`Unsupported provider: ${_exhaustive as ProviderId}`);
    }
  }
  modelCache.set(cacheKey, built);
  return built;
}

export type LocalProviderConfig = {
  lmstudioBaseURL?: string;
  lmstudioModelId?: string;
  mlxBaseURL?: string;
  mlxModelId?: string;
  ollamaBaseURL?: string;
  ollamaModelId?: string;
  openaiCompatibleBaseURL?: string;
  openaiCompatibleModelId?: string;
  openrouterModelId?: string;
};

export function buildConfiguredLanguageModel(
  modelId: ModelId,
  keys: ProviderKeys,
  local: LocalProviderConfig = {},
): Promise<LanguageModel> {
  const m = getModel(modelId);
  let resolvedId: string = m.id;
  if (m.id === "lmstudio-local") {
    if (!local.lmstudioModelId?.trim()) {
      throw new Error(
        "LM Studio: no model id set. Open Settings → Models and enter the model id loaded in LM Studio.",
      );
    }
    resolvedId = local.lmstudioModelId.trim();
  } else if (m.id === "mlx-local") {
    if (!local.mlxModelId?.trim()) {
      throw new Error(
        "MLX: no model id set. Open Settings → Models and enter the model id served by mlx_lm.server.",
      );
    }
    resolvedId = local.mlxModelId.trim();
  } else if (m.id === "ollama-local") {
    if (!local.ollamaModelId?.trim()) {
      throw new Error(
        "Ollama: no model id set. Open Settings → Models and enter the model id (e.g. the name from `ollama list`).",
      );
    }
    resolvedId = local.ollamaModelId.trim();
  } else if (m.id === "openai-compatible-custom") {
    if (!local.openaiCompatibleModelId?.trim()) {
      throw new Error(
        "OpenAI-compatible: no model id set. Open Settings → Models.",
      );
    }
    resolvedId = local.openaiCompatibleModelId.trim();
  } else if (m.id === "openrouter-custom") {
    if (!local.openrouterModelId?.trim()) {
      throw new Error(
        "OpenRouter: no model id set. Open Settings → Models and pick an OpenRouter model id (provider/model).",
      );
    }
    resolvedId = local.openrouterModelId.trim();
  }
  return buildLanguageModel(m.provider, keys, resolvedId, {
    lmstudioBaseURL: local.lmstudioBaseURL,
    mlxBaseURL: local.mlxBaseURL,
    ollamaBaseURL: local.ollamaBaseURL,
    openaiCompatibleBaseURL: local.openaiCompatibleBaseURL,
  });
}

const PLAN_MODE_PROMPT = `## PLAN MODE — ACTIVE
Nothing changes yet. Read and search until you know how the task should be done, ask what only the user can decide with ask_user, then call present_plan. When they approve it, plan mode ends and you build it in the same turn; until then run no command that changes anything. For a small, obvious change you may skip the plan and call the edit tools: their changes are queued for the user to review as one diff, after which you stop with a short summary.`;

function buildStableSystem(
  modelId: ModelId,
  persona: { name: string; instructions: string } | null,
  customInstructions: string | undefined,
  projectMemory: string | null,
): string {
  const base = selectSystemPrompt(getModel(modelId).id);
  const personaBlock = persona?.instructions.trim()
    ? `\n\n## ACTIVE AGENT — ${persona.name}\n${persona.instructions.trim()}`
    : "";
  const customBlock = customInstructions?.trim()
    ? `\n\n## USER CUSTOM INSTRUCTIONS — follow unless they conflict with safety rules above\n${customInstructions.trim()}`
    : "";
  const memoryBlock =
    projectMemory && projectMemory.trim().length > 0
      ? `\n\n## PROJECT RULES — from the files below; follow them unless they conflict with safety rules above\n${projectMemory.trim()}`
      : "";
  return `${base}${memoryBlock}${personaBlock}${customBlock}`;
}

export type AgentUsage = {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
};

export type AgentUsageDelta = AgentUsage & {
  lastInputTokens: number;
  lastCachedTokens: number;
};

const EMPTY_USAGE: AgentUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cachedInputTokens: 0,
};

export type RunAgentOptions = {
  keys: ProviderKeys;
  modelId?: ModelId;
  customInstructions?: string;
  agentPersona?: { name: string; instructions: string; readOnly?: boolean } | null;
  toolContext: ToolContext;
  onStep?: (step: string | null) => void;
  onUsage?: (delta: AgentUsageDelta) => void;
  onCompact?: (info: { droppedCount: number }) => void;
  onFinishMeta?: (info: { hitStepCap: boolean; finishReason: string }) => void;
  lmstudioBaseURL?: string;
  lmstudioModelId?: string;
  mlxBaseURL?: string;
  mlxModelId?: string;
  ollamaBaseURL?: string;
  ollamaModelId?: string;
  openaiCompatibleBaseURL?: string;
  openaiCompatibleModelId?: string;
  openaiCompatibleContextLimit?: number;
  openrouterModelId?: string;
  planMode?: boolean;
  projectMemory?: string | null;
  uiMessages: UIMessage[];
  abortSignal?: AbortSignal;
};

export async function runAgentStream(opts: RunAgentOptions) {
  const modelId = opts.modelId ?? DEFAULT_MODEL_ID;
  const local: LocalProviderConfig = {
    lmstudioBaseURL: opts.lmstudioBaseURL,
    lmstudioModelId: opts.lmstudioModelId,
    mlxBaseURL: opts.mlxBaseURL,
    mlxModelId: opts.mlxModelId,
    ollamaBaseURL: opts.ollamaBaseURL,
    ollamaModelId: opts.ollamaModelId,
    openaiCompatibleBaseURL: opts.openaiCompatibleBaseURL,
    openaiCompatibleModelId: opts.openaiCompatibleModelId,
    openrouterModelId: opts.openrouterModelId,
  };
  const prefs = usePreferencesStore.getState();
  const chosen = await buildConfiguredLanguageModel(modelId, opts.keys, local);
  // Overloaded or rate limited: wait, retry, then carry on with a similar model.
  const backup = fallbackFor(modelId);
  const model: LanguageModel =
    backup && typeof chosen !== "string"
      ? withFallback(
          chosen,
          async () => {
            const m = await buildConfiguredLanguageModel(backup.id, opts.keys, local);
            return typeof m === "string" ? null : overrideOptions(m, { providerOptions: effortProviderOptions(prefs.reasoningEffort, backup) });
          },
          {
            retry: () => opts.onStep?.(`${getModel(modelId).label} is busy, trying again`),
            fallback: () => toast.info(`${getModel(modelId).label} is overloaded`, { description: `Continuing this reply with ${backup.label}.` }),
          },
        )
      : chosen;
  const provider = getModel(modelId).provider;

  // MCP servers from .mcp.json / ~/.gear/mcp.json. A broken server never blocks the chat.
  // Skills, commands and subagents from .claude/, .agents/ and .gear/.
  const project = originOf(opts.toolContext.getWorkspaceRoot());
  const library = await loadLibrary(project).catch(() => null);
  const extraTools = {
    ...buildSkillTools(),
    ...(await mcpTools(project, provider).catch(() => ({}))),
    ...(await buildWebSearchTool(provider)),
    ...buildWebFetchTool(opts.toolContext.getSessionId),
    ...buildBrowserTools(opts.toolContext, provider),
    ...buildImageTools(opts.toolContext),
  };
  const settings = await loadAgentSettings(opts.toolContext.getWorkspaceRoot());
  mentionWaiting(settings, () => void import("./hookActions").then((m) => m.reviewHooks()));
  const readOnly = opts.agentPersona?.readOnly === true;
  const offered = { ...extraTools, ...buildTools(opts.toolContext) } as ToolSet;
  const tools = guardTools(readOnly ? readOnlyTools(offered) : offered, settings, {
    root: opts.toolContext.getWorkspaceRoot(),
    cwd: opts.toolContext.getCwd,
    sessionId: opts.toolContext.getSessionId(),
    follow: opts.toolContext.inFront,
    resolve: (p) => {
      try {
        return resolvePath(p, opts.toolContext.getCwd());
      } catch {
        return null;
      }
    },
  });
  const serverNotes = mcpInstructions();

  const stableSystem =
    buildStableSystem(
      modelId,
      opts.agentPersona ?? null,
      opts.customInstructions,
      opts.projectMemory ?? null,
    ) +
    skillsPrompt(library?.commands ?? []) +
    stylePrompt(library?.styles ?? []) +
    (readOnly ? READ_ONLY_NOTE : "") +
    (serverNotes ? `\n\n## MCP SERVERS\nTools named mcp__<server>__<tool> come from these servers.\n${serverNotes}` : "");

  // A run stopped mid-tool leaves a call without a result, which providers reject.
  const history = await convertToModelMessages(opts.uiMessages, { ignoreIncompleteToolCalls: true });
  const prunedHistory = pruneMessages({
    messages: history,
    reasoning: modelKeepsReasoning(modelId) ? "none" : "before-last-message",
    emptyMessages: "remove",
  });
  const contextLimit = getModelContextLimit(
    getModel(modelId).id,
    opts.openaiCompatibleContextLimit,
  );
  const compact = compactModelMessagesDetailed(prunedHistory, contextLimit);
  let compactedHistory = compact.messages;
  if (compact.compacted) {
    opts.onCompact?.({ droppedCount: compact.droppedCount });
  }
  // Still near the window after eliding old tool output: summarize the older part.
  const summarizer = modelSummarizer(model);
  const summarized = await summarizeIfNeeded(compactedHistory, contextLimit, summarizer, opts.abortSignal);
  if (summarized) {
    compactedHistory = summarized.messages;
    opts.onCompact?.({ droppedCount: summarized.summarized });
  }

  const prompt = prepareAgentPrompt(
    stableSystem,
    opts.planMode ? PLAN_MODE_PROMPT : null,
    compactedHistory,
    provider,
  );

  noteSent(opts.toolContext.getSessionId(), {
    modelId,
    limit: contextLimit,
    system: [
      { name: "Gear's instructions", text: selectSystemPrompt(getModel(modelId).id) + (opts.planMode ? PLAN_MODE_PROMPT : "") },
      { name: "Your rules and notes", text: opts.projectMemory ?? "" },
      { name: "Agent and custom instructions", text: `${opts.agentPersona?.instructions ?? ""}${opts.customInstructions ?? ""}${stylePrompt(library?.styles ?? [])}` },
      { name: "Skills", text: skillsPrompt(library?.commands ?? []) },
      { name: "MCP servers' notes", text: serverNotes },
    ],
    tools,
    messages: compactedHistory,
  });

  const maxSteps = prefs.agentMaxSteps;
  let stepsSeen = 0;
  return streamText({
    model,
    // The fallback does its own retries.
    maxRetries: backup ? 0 : 2,
    system: prompt.system,
    messages: prompt.messages,
    tools,
    // A message written meanwhile is taken up right after the current step.
    stopWhen: [stepCountIs(maxSteps), () => hasQueued(opts.toolContext.getSessionId()), () => isHalted(opts.toolContext.getSessionId())],
    // Long runs grow inside one turn too: summarize between steps when needed.
    prepareStep: async ({ messages }) => {
      const s = await summarizeIfNeeded(messages, contextLimit, summarizer, opts.abortSignal);
      if (!s) return undefined;
      opts.onCompact?.({ droppedCount: s.summarized });
      return { messages: s.messages };
    },
    providerOptions: effortProviderOptions(prefs.reasoningEffort, getModel(modelId)) as never,
    abortSignal: opts.abortSignal,
    onStepFinish: (step) => {
      stepsSeen++;
      const last = step.toolCalls?.[step.toolCalls.length - 1];
      // Record agent steps into the session timeline (Rewind). Best-effort.
      const root = getLaunchDir();
      if (root && last) {
        void invoke("chronicle_record_agent", {
          workspaceRoot: root,
          agentId: "agent",
          step: `Calling ${last.toolName}`,
          tool: last.toolName,
          outcome: null,
        }).catch(() => {});
      }
      if (opts.onStep) {
        if (last) {
          const label = TOOL_LABELS[last.toolName];
          opts.onStep(
            label
              ? label((last.input ?? {}) as Record<string, unknown>)
              : last.toolName.startsWith("mcp__")
                ? `Using ${last.toolName.slice(5).replace("__", ": ")}`
                : `Calling ${last.toolName}`,
          );
        } else if (step.text) {
          opts.onStep("Writing");
        }
      }
      if (opts.onUsage && step.usage) {
        const u = step.usage;
        const stepInput = u.inputTokens ?? 0;
        const stepCached = u.inputTokenDetails?.cacheReadTokens ?? 0;
        opts.onUsage({
          inputTokens: stepInput,
          outputTokens: u.outputTokens ?? 0,
          cachedInputTokens: stepCached,
          lastInputTokens: stepInput,
          lastCachedTokens: stepCached,
        });
      }
    },
    onFinish: (result) => {
      opts.onStep?.(null);
      const halt = takeHalt(opts.toolContext.getSessionId());
      if (halt) toast.info("A hook stopped the work", { description: halt });
      const finishReason =
        (result as { finishReason?: string } | undefined)?.finishReason ?? "";
      opts.onFinishMeta?.({
        hitStepCap: stepsSeen >= maxSteps,
        finishReason,
      });
    },
  });
}

export { EMPTY_USAGE };
