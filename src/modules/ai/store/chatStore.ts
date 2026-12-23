import { Chat, type UIMessage } from "@ai-sdk/react";
import {
  type ChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
} from "ai";
import { create } from "zustand";
import {
  DEFAULT_MODEL_ID,
  getModel,
  providerNeedsKey,
  type ModelId,
  type ProviderId,
} from "../config";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { getEffectiveCustomInstructions } from "@/modules/settings/workspaceConfig";
import { BUILTIN_AGENTS } from "../lib/agents";
import { autoModelFor, useAutoModel } from "../lib/autoModel";
import { startTurn } from "../lib/checkpoints";
import { setOrigins } from "../lib/isolated";
import { removeLoopsOf } from "../lib/schedules";
import { recordUsage } from "../lib/usage";
import { isBusyRun, seen, setRun, useRuns } from "./runsStore";
import { useAgentsStore } from "./agentsStore";
import { usePlanStore } from "./planStore";
import { useTodosStore } from "./todoStore";
import type { AgentUsage } from "../lib/agent";
import { EMPTY_PROVIDER_KEYS, type ProviderKeys } from "../lib/keyring";
import {
  deleteSessionData,
  deriveTitle,
  loadAll,
  loadMessages,
  newSessionId,
  saveActiveId,
  saveMessages,
  saveSessionsList,
  flushSessionsToDisk,
  type SessionMeta,
} from "../lib/sessions";
import { pushRecentModel } from "../lib/modelPrefs";
import { createContextAwareTransport } from "../lib/transport";
import type { ToolContext } from "../tools/tools";

export type AiDock = "right" | "bottom";
const DOCK_KEY = "gear.ai.dock";
function readDock(): AiDock {
  try {
    return localStorage.getItem(DOCK_KEY) === "bottom" ? "bottom" : "right";
  } catch {
    return "right";
  }
}

type Live = {
  getCwd: () => string | null;
  getTerminalContext: () => string | null;
  isActiveTerminalPrivate: () => boolean;
  injectIntoActivePty: (text: string) => boolean;
  getWorkspaceRoot: () => string | null;
  getActiveFile: () => string | null;
  openPreview: (url: string) => boolean;
  spawnManagedAgent: (
    prompt: string,
    sessionId: string,
  ) => { tabId: number; leafId: number } | null;
  readLeafBuffer: (leafId: number) => string | null;
};

export type AgentRunStatus =
  | "idle"
  | "thinking"
  | "streaming"
  | "awaiting-approval"
  | "error";

export type AgentMeta = {
  status: AgentRunStatus;
  step: string | null;
  approvalsPending: number;
  error: string | null;
  tokens: AgentUsage;
  lastInputTokens: number;
  lastCachedTokens: number;
  hitStepCap: boolean;
  compactionNotice: { droppedCount: number; at: number } | null;
};

const ZERO_USAGE: AgentUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cachedInputTokens: 0,
};

const IDLE_META: AgentMeta = {
  status: "idle",
  step: null,
  approvalsPending: 0,
  error: null,
  tokens: ZERO_USAGE,
  lastInputTokens: 0,
  lastCachedTokens: 0,
  hitStepCap: false,
  compactionNotice: null,
};

export type MiniState = {
  open: boolean;
};

export type PendingSelection = {
  id: string;
  text: string;
  source: "terminal" | "editor";
};

export type ApprovalResponder = (
  approvalId: string,
  approved: boolean,
) => void;

type StoreState = {
  live: Live;
  setLive: (live: Live) => void;

  /**
   * Set by AgentRunBridge each render. Lets surfaces outside the chat hook
   * tree (e.g. the AI diff tab in the editor area) resolve a pending tool
   * approval through the active session's `addToolApprovalResponse`.
   */
  approvalResponder: ApprovalResponder | null;
  setApprovalResponder: (fn: ApprovalResponder | null) => void;
  respondToApproval: (approvalId: string, approved: boolean) => void;

  apiKeys: ProviderKeys;
  setApiKeys: (keys: ProviderKeys) => void;
  setApiKey: (provider: ProviderId, key: string | null) => void;

  selectedModelId: ModelId;
  setSelectedModelId: (id: ModelId) => void;

  mini: MiniState;
  openMini: () => void;
  closeMini: () => void;
  /** Where the AI panel docks: beside the workspace, or under it. */
  dock: AiDock;
  setDock: (dock: AiDock) => void;
  toggleMini: () => void;

  panelOpen: boolean;
  openPanel: () => void;
  closePanel: () => void;
  togglePanel: () => void;

  focusSignal: number;
  pendingPrefill: string | null;
  focusInput: (prefill?: string | null) => void;
  consumePrefill: () => string | null;

  pendingSelections: PendingSelection[];
  attachSelection: (text: string, source: "terminal" | "editor") => void;
  consumeSelections: () => PendingSelection[];

  agentMeta: AgentMeta;
  patchAgentMeta: (patch: Partial<AgentMeta>) => void;
  resetAgentMeta: () => void;

  // Sessions
  sessionsHydrated: boolean;
  sessions: SessionMeta[];
  activeSessionId: string | null;
  hydrateSessions: () => Promise<void>;
  newSession: () => string;
  switchSession: (id: string) => void;
  /** `copyIsGone`: its copy of the project was already dealt with. */
  deleteSession: (id: string, copyIsGone?: boolean) => void;
  /** Adds a chat without showing it. */
  addSession: (more: Omit<SessionMeta, "id" | "createdAt" | "updatedAt">) => string;
  patchSession: (id: string, patch: Partial<SessionMeta>) => void;
  /** Reads a saved chat's messages, before it is used without being opened. */
  ensureLoaded: (id: string) => Promise<void>;
  stopSession: (id: string) => void;
  /** A new chat that starts with these messages; the current one stays as it is. */
  forkSession: (messages: UIMessage[], suffix?: string) => string;
  renameSession: (id: string, title: string) => void;
  pinSession: (id: string, pinned: boolean) => void;
  /** Persist messages of a session and bump its updatedAt + auto-title. */
  persistMessages: (id: string, messages: UIMessage[]) => void;
};

const NOOP_LIVE: Live = {
  getCwd: () => null,
  getTerminalContext: () => null,
  isActiveTerminalPrivate: () => false,
  injectIntoActivePty: () => false,
  getWorkspaceRoot: () => null,
  getActiveFile: () => null,
  openPreview: () => false,
  spawnManagedAgent: () => null,
  readLeafBuffer: () => null,
};

// Whether the AI panel was open, so a relaunch shows it the same way.
const PANEL_KEY = "gear.ai.panelState";
function readPanelState(): { panel: boolean; mini: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(PANEL_KEY) ?? "null") as { panel?: unknown; mini?: unknown } | null;
    return { panel: v?.panel === true, mini: v?.mini === true };
  } catch {
    return { panel: false, mini: false };
  }
}

const dropGoalOf = (id: string) => void import("../lib/goal").then((m) => m.dropGoal(id));

const CHATS_LRU_CAP = 8;
const chats = new Map<string, Chat<UIMessage>>();

function touchChat(id: string, c: Chat<UIMessage>) {
  if (chats.has(id)) chats.delete(id);
  chats.set(id, c);
  while (chats.size > CHATS_LRU_CAP) {
    // One that is at work isn't dropped, however long ago it was opened.
    const oldest = [...chats].find(([k, x]) => k !== id && k !== useChatStore.getState().activeSessionId && x.status !== "submitted" && x.status !== "streaming" && !isBusyRun(k))?.[0];
    if (!oldest) break;
    flushPersistEntry(oldest);
    chats.delete(oldest);
  }
  tellLive();
}
/** Which chats exist, for what watches them; after the render that may have made one. */
function tellLive() {
  queueMicrotask(() => {
    const live = [...chats.keys()];
    const old = useRuns.getState().live;
    if (live.length !== old.length || live.some((x) => !old.includes(x))) useRuns.setState({ live });
  });
}
// Initial messages for a session, populated at hydration time and consumed
// when the matching Chat is constructed.
const seedMessages = new Map<string, UIMessage[]>();

// Trailing debounce for per-token message persistence. Streaming fires
// `persistMessages` on every token; without this we'd JSON-serialize the
// full message array and round-trip to the store plugin per token, which
// stalls the UI. Flush on idle (status transition) via `flushPersist`.
const PERSIST_DEBOUNCE_MS = 300;
const pendingPersist = new Map<
  string,
  { latest: UIMessage[]; timer: ReturnType<typeof setTimeout> }
>();

function flushPersistEntry(id: string) {
  const entry = pendingPersist.get(id);
  if (!entry) return;
  clearTimeout(entry.timer);
  pendingPersist.delete(id);
  void saveMessages(id, entry.latest);
}

/**
 * Saves every chat that has unsaved messages and writes the store to disk, for
 * quitting or hiding the app. Nothing waits on the debounce timer.
 */
export async function flushChatsBeforeQuit(): Promise<void> {
  const writes = Array.from(pendingPersist.entries()).map(([id, entry]) => {
    clearTimeout(entry.timer);
    pendingPersist.delete(id);
    return saveMessages(id, entry.latest);
  });
  await Promise.allSettled(writes);
  await flushSessionsToDisk().catch(() => {});
}

export function flushPersist(id?: string): void {
  if (id) {
    flushPersistEntry(id);
    return;
  }
  for (const key of Array.from(pendingPersist.keys())) flushPersistEntry(key);
}

function makeChat(sessionId: string): Chat<UIMessage> {
  const readCache = new Map<string, { size: number; hash: number }>();
  const meta = () => useChatStore.getState().sessions.find((s) => s.id === sessionId);
  const isActive = () => useChatStore.getState().activeSessionId === sessionId;
  const modelId = (): ModelId => {
    const own = meta()?.modelId;
    if (own) return own;
    const { selectedModelId } = useChatStore.getState();
    return useAutoModel.getState().on ? autoModelFor(selectedModelId, chats.get(sessionId)?.messages ?? []) : selectedModelId;
  };
  // Plan mode is for the work in the project; an agent with its own copy can't harm it.
  const planning = () => usePlanStore.getState().active && (!meta()?.copy || isActive());
  const toolContext: ToolContext = {
    getCwd: () => meta()?.root ?? useChatStore.getState().live.getCwd(),
    getWorkspaceRoot: () =>
      meta()?.root ?? useChatStore.getState().live.getWorkspaceRoot(),
    getTerminalContext: () =>
      useChatStore.getState().live.getTerminalContext(),
    isActiveTerminalPrivate: () =>
      useChatStore.getState().live.isActiveTerminalPrivate(),
    // Nothing is typed for the user by a chat they aren't looking at.
    injectIntoActivePty: (text) =>
      isActive() && useChatStore.getState().live.injectIntoActivePty(text),
    openPreview: (url) => useChatStore.getState().live.openPreview(url),
    spawnAgent: (prompt) =>
      useChatStore.getState().live.spawnManagedAgent(prompt, sessionId),
    readAgentOutput: (leafId) =>
      useChatStore.getState().live.readLeafBuffer(leafId),
    readCache,
    getSessionId: () => sessionId,
    inFront: isActive,
    planning,
    gitDir: () => (meta()?.copy ? `${meta()?.copy?.top}/.git` : null),
  };

  const transport = createContextAwareTransport({
    getKeys: () => useChatStore.getState().apiKeys,
    toolContext,
    getModelId: modelId,
    getCustomInstructions: () =>
      getEffectiveCustomInstructions(
        usePreferencesStore.getState().customInstructions,
      ),
    getAgentPersona: () => {
      const { activeId, customAgents } = useAgentsStore.getState();
      const all = [...BUILTIN_AGENTS, ...customAgents];
      const a = all.find((x) => x.id === activeId) ?? BUILTIN_AGENTS[0];
      return { name: a.name, instructions: a.instructions, readOnly: a.readOnly };
    },
    getLive: () => {
      const live = useChatStore.getState().live;
      const root = meta()?.root;
      return {
        cwd: root ?? live.getCwd(),
        terminalPrivate: live.isActiveTerminalPrivate(),
        workspaceRoot: root ?? live.getWorkspaceRoot(),
        activeFile: root ? null : live.getActiveFile(),
        note: meta()?.copy ? "You work in your own copy of the project (a git worktree), so other agents and the user aren't disturbed. Stay inside workspace_root. The user brings your changes over when they have looked at them; don't merge, push or touch the original folder." : undefined,
      };
    },
    getPlanMode: planning,
    getLmstudioBaseURL: () => usePreferencesStore.getState().lmstudioBaseURL,
    getLmstudioModelId: () => usePreferencesStore.getState().lmstudioModelId,
    getMlxBaseURL: () => usePreferencesStore.getState().mlxBaseURL,
    getMlxModelId: () => usePreferencesStore.getState().mlxModelId,
    getOllamaBaseURL: () => usePreferencesStore.getState().ollamaBaseURL,
    getOllamaModelId: () => usePreferencesStore.getState().ollamaModelId,
    getOpenaiCompatibleBaseURL: () =>
      usePreferencesStore.getState().openaiCompatibleBaseURL,
    getOpenaiCompatibleModelId: () =>
      usePreferencesStore.getState().openaiCompatibleModelId,
    getOpenaiCompatibleContextLimit: () =>
      usePreferencesStore.getState().openaiCompatibleContextLimit,
    getOpenrouterModelId: () =>
      usePreferencesStore.getState().openrouterModelId,
    onStep: (step) => {
      if (isActive()) useChatStore.getState().patchAgentMeta({ step });
      else if (isBusyRun(sessionId)) setRun(sessionId, { ...useRuns.getState().runs[sessionId], step });
    },
    onCompact: (info) => {
      if (isActive()) useChatStore.getState().patchAgentMeta({
        compactionNotice: { droppedCount: info.droppedCount, at: Date.now() },
      });
    },
    onFinishMeta: (info) => {
      if (isActive()) useChatStore.getState().patchAgentMeta({ hitStepCap: info.hitStepCap });
    },
    onUsage: (delta) => {
      recordUsage(modelId(), delta);
      if (!isActive()) return;
      const cur = useChatStore.getState().agentMeta.tokens;
      useChatStore.getState().patchAgentMeta({
        tokens: {
          inputTokens: cur.inputTokens + delta.inputTokens,
          outputTokens: cur.outputTokens + delta.outputTokens,
          cachedInputTokens: cur.cachedInputTokens + delta.cachedInputTokens,
        },
        lastInputTokens: delta.lastInputTokens,
        lastCachedTokens: delta.lastCachedTokens,
      });
    },
  }) as unknown as ChatTransport<UIMessage>;

  const initialMessages = seedMessages.get(sessionId);
  seedMessages.delete(sessionId);

  return new Chat<UIMessage>({
    id: sessionId,
    transport,
    messages: initialMessages,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onError: (e) => {
      if (isActive()) useChatStore.getState().patchAgentMeta({
        status: "error",
        error: e instanceof Error ? e.message : String(e),
      });
    },
  });
}

export const useChatStore = create<StoreState>((set, get) => ({
  live: NOOP_LIVE,
  setLive: (live) => set({ live }),

  approvalResponder: null,
  setApprovalResponder: (fn) => set({ approvalResponder: fn }),
  respondToApproval: (approvalId, approved) => {
    const fn = get().approvalResponder;
    if (fn) fn(approvalId, approved);
  },

  apiKeys: { ...EMPTY_PROVIDER_KEYS },
  setApiKeys: (keys) => set({ apiKeys: keys }),
  setApiKey: (provider, key) => {
    set({ apiKeys: { ...get().apiKeys, [provider]: key } });
  },

  selectedModelId: DEFAULT_MODEL_ID,
  setSelectedModelId: (id) => {
    set({ selectedModelId: id });
    const active = get().activeSessionId;
    // A chat with a model of its own changes to the one picked while it is on screen.
    if (active && get().sessions.some((s) => s.id === active && s.modelId)) get().patchSession(active, { modelId: id });
    void pushRecentModel(id);
  },

  mini: { open: readPanelState().mini },
  dock: readDock(),
  setDock: (dock) => {
    try {
      localStorage.setItem(DOCK_KEY, dock);
    } catch {
      /* per-viewer nicety only */
    }
    set({ dock });
  },
  openMini: () => set({ mini: { open: true } }),
  closeMini: () => set({ mini: { open: false } }),
  toggleMini: () => set((s) => ({ mini: { open: !s.mini.open } })),

  panelOpen: readPanelState().panel,
  openPanel: () => set({ panelOpen: true }),
  closePanel: () => set({ panelOpen: false }),
  togglePanel: () => set((s) => ({ panelOpen: !s.panelOpen })),

  focusSignal: 0,
  pendingPrefill: null,
  focusInput: (prefill = null) =>
    set((s) => ({
      panelOpen: true,
      focusSignal: s.focusSignal + 1,
      pendingPrefill: prefill ?? null,
    })),
  consumePrefill: () => {
    const v = get().pendingPrefill;
    if (v != null) set({ pendingPrefill: null });
    return v;
  },

  pendingSelections: [],
  attachSelection: (text, source) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const id = `sel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    set((s) => ({
      panelOpen: true,
      focusSignal: s.focusSignal + 1,
      pendingSelections: [...s.pendingSelections, { id, text: trimmed, source }],
    }));
  },
  consumeSelections: () => {
    const v = get().pendingSelections;
    if (v.length > 0) set({ pendingSelections: [] });
    return v;
  },

  agentMeta: IDLE_META,
  patchAgentMeta: (patch) =>
    set((s) => ({ agentMeta: { ...s.agentMeta, ...patch } })),
  resetAgentMeta: () => set({ agentMeta: IDLE_META }),

  sessionsHydrated: false,
  sessions: [],
  activeSessionId: null,

  hydrateSessions: async () => {
    if (get().sessionsHydrated) return;
    const { sessions, activeId } = await loadAll();

    // Reopen exactly where the user left off: the chat that was active,
    // with its messages, as long as it still exists.
    const last = activeId ? sessions.find((s) => s.id === activeId) : undefined;
    if (last) {
      const m = await loadMessages(last.id).catch(() => null);
      if (m && m.length > 0 && !chats.has(last.id)) seedMessages.set(last.id, m);
      set({ sessions, activeSessionId: last.id, sessionsHydrated: true });
      return;
    }

    // Nothing to resume: reuse an empty "New chat" from the last run rather
    // than stacking placeholders, or start one.
    const reusable = sessions[0]?.title === "New chat" ? sessions[0] : null;
    let nextSessions: SessionMeta[];
    let freshId: string;
    if (reusable) {
      nextSessions = sessions;
      freshId = reusable.id;
    } else {
      freshId = newSessionId();
      const fresh: SessionMeta = {
        id: freshId,
        title: "New chat",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      nextSessions = [fresh, ...sessions];
      void saveSessionsList(nextSessions);
    }
    void saveActiveId(freshId);

    set({
      sessions: nextSessions,
      activeSessionId: freshId,
      sessionsHydrated: true,
    });
  },

  newSession: () => {
    const id = newSessionId();
    const meta: SessionMeta = {
      id,
      title: "New chat",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const next = [meta, ...get().sessions];
    set({ sessions: next, activeSessionId: id, agentMeta: IDLE_META });
    void saveSessionsList(next);
    void saveActiveId(id);
    return id;
  },

  forkSession: (messages, suffix = "branch") => {
    const from = get().sessions.find((s) => s.id === get().activeSessionId);
    const id = newSessionId();
    const now = Date.now();
    const meta: SessionMeta = { id, title: `${(from?.title || "Chat").replace(/ \((branch|continued)\)$/, "")} (${suffix})`, createdAt: now, updatedAt: now };
    const next = [meta, ...get().sessions];
    seedMessages.set(id, structuredClone(messages));
    void saveMessages(id, messages);
    set({ sessions: next, activeSessionId: id, agentMeta: IDLE_META });
    void saveSessionsList(next);
    void saveActiveId(id);
    return id;
  },

  switchSession: (id) => {
    if (get().activeSessionId === id) return;
    if (!get().sessions.some((s) => s.id === id)) return;

    // Lazily seed the chat with persisted messages the first time we open
    // this session. Subsequent switches reuse the cached Chat instance.
    const flip = () => {
      const own = get().sessions.find((s) => s.id === id)?.modelId as ModelId | undefined;
      set({ activeSessionId: id, agentMeta: IDLE_META, ...(own ? { selectedModelId: own } : {}) });
      seen(id);
      void saveActiveId(id);
    };
    if (chats.has(id) || seedMessages.has(id)) {
      flip();
      return;
    }
    void loadMessages(id).then((m) => {
      if (m && m.length > 0 && !chats.has(id)) seedMessages.set(id, m);
      flip();
    });
  },

  addSession: (more) => {
    const id = newSessionId();
    const now = Date.now();
    const next = [{ id, createdAt: now, updatedAt: now, ...more }, ...get().sessions];
    set({ sessions: next });
    void saveSessionsList(next);
    return id;
  },

  patchSession: (id, patch) => {
    const next = get().sessions.map((s) => (s.id === id ? { ...s, ...patch } : s));
    set({ sessions: next });
    void saveSessionsList(next);
  },

  ensureLoaded: async (id) => {
    if (chats.has(id) || seedMessages.has(id)) return;
    const m = await loadMessages(id).catch(() => null);
    if (m?.length && !chats.has(id)) seedMessages.set(id, m);
  },

  stopSession: (id) => {
    void chats.get(id)?.stop();
  },

  deleteSession: (id, copyIsGone) => {
    if (!copyIsGone && get().sessions.find((s) => s.id === id)?.copy) {
      void import("../lib/worktreeAgent").then(async (m) => {
        if (await m.removeCopy(id)) get().deleteSession(id, true);
      });
      return;
    }
    const remaining = get().sessions.filter((s) => s.id !== id);
    chats.get(id)?.stop();
    chats.delete(id);
    tellLive();
    setRun(id, { state: "idle" });
    seedMessages.delete(id);
    const pend = pendingPersist.get(id);
    if (pend) {
      clearTimeout(pend.timer);
      pendingPersist.delete(id);
    }
    void deleteSessionData(id);
    removeLoopsOf(id);
    dropGoalOf(id);
    void useTodosStore.getState().clearSession(id);

    if (remaining.length === 0) {
      const fresh: SessionMeta = {
        id: newSessionId(),
        title: "New chat",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      set({ sessions: [fresh], activeSessionId: fresh.id });
      void saveSessionsList([fresh]);
      void saveActiveId(fresh.id);
      return;
    }

    const wasActive = get().activeSessionId === id;
    const nextActive = wasActive ? remaining[0].id : get().activeSessionId;
    set({ sessions: remaining, activeSessionId: nextActive });
    void saveSessionsList(remaining);
    if (wasActive) void saveActiveId(nextActive);
  },

  pinSession: (id, pinned) => {
    const next = get().sessions.map((s) => (s.id === id ? { ...s, pinned } : s));
    set({ sessions: next });
    void saveSessionsList(next);
  },

  renameSession: (id, title) => {
    const next = get().sessions.map((s) =>
      s.id === id ? { ...s, title, updatedAt: Date.now() } : s,
    );
    set({ sessions: next });
    void saveSessionsList(next);
  },

  persistMessages: (id, messages) => {
    // Debounce the message-blob write so streaming doesn't pound the store.
    const existing = pendingPersist.get(id);
    if (existing) clearTimeout(existing.timer);
    const timer = setTimeout(() => {
      const entry = pendingPersist.get(id);
      if (!entry) return;
      pendingPersist.delete(id);
      void saveMessages(id, entry.latest);
    }, PERSIST_DEBOUNCE_MS);
    pendingPersist.set(id, { latest: messages, timer });

    // Update zustand session list only when the derived title actually
    // changes — otherwise we'd rewrite the sessions array (and trigger
    // re-renders + a store write) on every token.
    const sessions = get().sessions;
    const meta = sessions.find((s) => s.id === id);
    if (!meta) return;
    const isUntitled = !meta.title || meta.title === "New chat";
    if (!isUntitled) return;
    const nextTitle = deriveTitle(messages);
    if (nextTitle === meta.title) return;
    const next = sessions.map((s) =>
      s.id === id ? { ...s, title: nextTitle, updatedAt: Date.now() } : s,
    );
    set({ sessions: next });
    void saveSessionsList(next);
  },
}));

export function getAgentMeta(): AgentMeta {
  return useChatStore.getState().agentMeta;
}

export function getActiveProviderKey(): string | null {
  const { selectedModelId, apiKeys } = useChatStore.getState();
  return apiKeys[getModel(selectedModelId).provider] ?? null;
}

export function hasKeyForModel(modelId: ModelId): boolean {
  const { apiKeys } = useChatStore.getState();
  const provider = getModel(modelId).provider;
  return providerNeedsKey(provider) ? !!apiKeys[provider] : true;
}

/** `quietly`: looking at it doesn't make it a recently used one. */
export function getOrCreateChat(sessionId: string, quietly = false): Chat<UIMessage> {
  const existing = chats.get(sessionId);
  if (existing && quietly) return existing;
  if (existing) {
    touchChat(sessionId, existing);
    return existing;
  }
  const c = makeChat(sessionId);
  touchChat(sessionId, c);
  return c;
}

export function getChat(sessionId?: string): Chat<UIMessage> | undefined {
  if (sessionId) return chats.get(sessionId);
  const id = useChatStore.getState().activeSessionId;
  return id ? chats.get(id) : undefined;
}

/** Asks for the last reply again. */
export async function retryReply(messageId: string): Promise<void> {
  const id = useChatStore.getState().activeSessionId;
  if (!id) return;
  useChatStore.getState().patchAgentMeta({ hitStepCap: false, error: null });
  await getOrCreateChat(id).regenerate({ messageId });
}

/** Rewrites a sent message and continues from there; what came after it is dropped. */
export async function resendEdited(messageId: string, change: (text: string) => string): Promise<void> {
  const id = useChatStore.getState().activeSessionId;
  if (!id) return;
  const chat = getOrCreateChat(id);
  const at = chat.messages.findIndex((m) => m.id === messageId);
  if (at < 0) return;
  const old = chat.messages[at];
  const parts = old.parts.map((p) => (p.type === "text" ? { ...p, text: change(p.text) } : p));
  chat.messages = chat.messages.slice(0, at);
  useChatStore.getState().patchAgentMeta({ hitStepCap: false, error: null, compactionNotice: null });
  await chat.sendMessage({ role: "user", parts, metadata: { checkpoint: startTurn() } } as Parameters<typeof chat.sendMessage>[0]);
}

export async function sendMessage(text: string): Promise<boolean> {
  const state = useChatStore.getState();
  const sessionId = state.activeSessionId;
  if (!sessionId) return false;
  if (providerNeedsKey(getModel(state.selectedModelId).provider) && !getActiveProviderKey()) return false;
  const c = getOrCreateChat(sessionId);
  await c.sendMessage({ text });
  return true;
}

export function stop(): void {
  const id = useChatStore.getState().activeSessionId;
  if (!id) return;
  void chats.get(id)?.stop();
}

useChatStore.subscribe((s, prev) => {
  if (s.sessions !== prev.sessions) setOrigins(s.sessions);
});

// Remember the panel's open state across launches.
useChatStore.subscribe((s, prev) => {
  if (s.panelOpen === prev.panelOpen && s.mini.open === prev.mini.open) return;
  try {
    localStorage.setItem(PANEL_KEY, JSON.stringify({ panel: s.panelOpen, mini: s.mini.open }));
  } catch {
    /* a nicety: the chat itself is saved elsewhere */
  }
});
