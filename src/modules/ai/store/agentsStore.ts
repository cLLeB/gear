import { emit, listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import {
  BUILTIN_AGENTS,
  loadAgents,
  newAgentId,
  saveActiveAgentId,
  saveCustomAgents,
  type Agent,
} from "../lib/agents";

export const AGENTS_CHANGED = "Gear://ai-agents-changed";

type AgentsState = {
  hydrated: boolean;
  customAgents: Agent[];
  activeId: string;
  /** All agents, builtin first. */
  all: () => Agent[];
  hydrate: () => Promise<void>;
  setActiveId: (id: string) => void;
  upsert: (agent: Agent) => void;
  remove: (id: string) => void;
};

let initialized = false;

function broadcast(): void {
  void emit(AGENTS_CHANGED);
}

function profile(s: AgentsState): void {
  const agent = s.all().find((a) => a.id === s.activeId);
  if (agent && (agent.modelId || agent.mode)) void import("../lib/agentProfile").then((m) => m.applyProfile(agent));
}

export const useAgentsStore = create<AgentsState>((set, get) => ({
  hydrated: false,
  customAgents: [],
  activeId: BUILTIN_AGENTS[0].id,
  all: () => [...BUILTIN_AGENTS, ...get().customAgents],
  hydrate: async () => {
    if (initialized) return;
    initialized = true;
    const { custom, activeId } = await loadAgents();
    set({ customAgents: custom, activeId, hydrated: true });

    void listen(AGENTS_CHANGED, async () => {
      const fresh = await loadAgents();
      // Picked in another window, the settings for one.
      const changed = fresh.activeId !== get().activeId;
      set({ customAgents: fresh.custom, activeId: fresh.activeId });
      if (changed) profile(get());
    });
  },
  setActiveId: (id) => {
    set({ activeId: id });
    profile(get());
    void saveActiveAgentId(id).then(broadcast);
  },
  upsert: (agent) => {
    if (agent.builtIn) return;
    const list = get().customAgents;
    const idx = list.findIndex((a) => a.id === agent.id);
    const next =
      idx === -1 ? [...list, agent] : list.map((a) => (a.id === agent.id ? agent : a));
    set({ customAgents: next });
    void saveCustomAgents(next).then(broadcast);
  },
  remove: (id) => {
    const list = get().customAgents.filter((a) => a.id !== id);
    set({ customAgents: list });
    let active = get().activeId;
    if (active === id) {
      active = BUILTIN_AGENTS[0].id;
      set({ activeId: active });
      void saveActiveAgentId(active);
    }
    void saveCustomAgents(list).then(broadcast);
  },
}));

export { newAgentId };
