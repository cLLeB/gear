// Keeps settings the same on all of a user's computers: shortly after a change,
// when Gear starts, and now and then while it is open.

import { emit, listen } from "@tauri-apps/api/event";
import { LazyStore } from "@tauri-apps/plugin-store";
import { toast } from "sonner";
import { create as createStore } from "zustand";
import { loadAgents, saveCustomAgents } from "@/modules/ai/lib/agents";
import { loadSnippets, saveSnippets } from "@/modules/ai/lib/snippets";
import { AGENTS_CHANGED } from "@/modules/ai/store/agentsStore";
import { SNIPPETS_CHANGED } from "@/modules/ai/store/snippetsStore";
import { quickPick } from "@/modules/quick-pick";
import { loadCustomThemes, onCustomThemesChange, saveCustomThemes } from "@/modules/theme/customThemes";
import { exportSettings, importSettings, onPreferencesChange } from "../store";
import * as github from "./github";
import { applyTo, changes, type Everything, type Items, merge, same, toItems } from "./items";

interface Saved {
  on: boolean;
  login: string;
  /** What both sides held after the last sync. */
  base: Items;
  at: number;
}

interface SyncState {
  on: boolean;
  login: string;
  at: number;
  busy: boolean;
  error: string | null;
}

export const useSettingsSync = createStore<SyncState>(() => ({ on: false, login: "", at: 0, busy: false, error: null }));

const AFTER_CHANGE_MS = 10_000;
const EVERY_MS = 30 * 60_000;
const ON_FOCUS_MS = 10 * 60_000;

const store = new LazyStore("gear-settings-sync.json", { defaults: {}, autoSave: false });
let saved: Saved = { on: false, login: "", base: {}, at: 0 };

async function save(next: Saved): Promise<void> {
  saved = next;
  useSettingsSync.setState({ on: next.on, login: next.login, at: next.at });
  await store.set("state", next);
  await store.save();
}

async function collect(): Promise<Everything> {
  const [prefs, themes, snippets, agents] = await Promise.all([exportSettings(), loadCustomThemes(), loadSnippets(), loadAgents()]);
  return { prefs, themes, snippets, agents: agents.custom };
}

async function apply(from: Everything, next: Items): Promise<number> {
  const list = changes(toItems(from), next);
  if (!list.length) return 0;
  const to = applyTo(from, list);
  const prefs = Object.fromEntries(Object.entries(to.prefs).filter(([k, v]) => !same(v, from.prefs[k])));
  if (Object.keys(prefs).length) await importSettings(prefs);
  if (!same(to.themes, from.themes)) await saveCustomThemes(to.themes);
  if (!same(to.snippets, from.snippets)) {
    await saveSnippets(to.snippets);
    await emit(SNIPPETS_CHANGED);
  }
  if (!same(to.agents, from.agents)) {
    await saveCustomAgents(to.agents);
    await emit(AGENTS_CHANGED);
  }
  return list.length;
}

/** One round; `prefer` says whose value counts where both sides changed. */
async function round(login: string, prefer: "here" | "there"): Promise<number> {
  for (let attempt = 0; attempt < 4; attempt++) {
    let there = await github.read(login);
    if (!there) {
      await github.create(login);
      there = { sha: null, items: {} };
    }
    const all = await collect();
    const next = merge(saved.base, toItems(all), there.items, prefer);
    if ((there.sha === null || !same(next, there.items)) && (await github.write(login, next, there.sha)) === null) continue;
    const applied = await apply(all, next);
    await save({ on: true, login, base: next, at: Date.now() });
    return applied;
  }
  throw new github.SyncError("Another computer keeps changing the settings; trying again later");
}

let running: Promise<boolean> | null = null;

function sync(prefer: "here" | "there" = "here", login = saved.login): Promise<boolean> {
  running ??= (async () => {
    useSettingsSync.setState({ busy: true });
    try {
      const applied = await round(login, prefer);
      useSettingsSync.setState({ error: null });
      if (applied) toast.info("Settings updated from your other computer", { id: "settings-sync", description: undefined });
      return true;
    } catch (e) {
      useSettingsSync.setState({ error: String(e instanceof Error ? e.message : e) });
      return false;
    } finally {
      useSettingsSync.setState({ busy: false });
      running = null;
    }
  })();
  return running;
}

export async function syncNow(): Promise<void> {
  if (!saved.on) return void turnOnSync();
  if (await sync()) toast.success("Settings are in sync", { id: "settings-sync", description: `With ${saved.login}/${github.REPO}, a private repository on GitHub.` });
  else toast.error("Couldn't sync settings", { id: "settings-sync", description: useSettingsSync.getState().error ?? undefined });
}

export async function turnOnSync(): Promise<void> {
  if (useSettingsSync.getState().busy) return;
  useSettingsSync.setState({ busy: true, error: null });
  let login: string;
  let there: github.Stored | null;
  try {
    login = await github.whoAmI();
    there = await github.read(login);
  } catch (e) {
    useSettingsSync.setState({ error: String(e instanceof Error ? e.message : e) });
    return void toast.error("Couldn't turn on settings sync", { description: useSettingsSync.getState().error ?? undefined });
  } finally {
    useSettingsSync.setState({ busy: false });
  }
  const repo = `${login}/${github.REPO}`;
  let prefer: "here" | "there" = "here";
  if (there && Object.keys(there.items).length) {
    const pick = await quickPick(
      [
        { value: "there" as const, label: "Use the synced settings", detail: `Where they differ, ${repo} replaces what this computer has` },
        { value: "here" as const, label: "Use this computer's settings", detail: "Where they differ, they replace the synced ones, and so those of your other computers" },
      ],
      { title: "There are synced settings already" },
    );
    if (!pick) return;
    prefer = pick;
  } else {
    const ok = await quickPick([{ value: true, label: there ? `Sync with ${repo}` : `Create the private repository ${repo} and sync`, detail: "Themes, shortcuts, editor, terminal and AI preferences, prompts and agents. Never API keys, and nothing that runs programs." }], { title: "Sync settings between your computers" });
    if (!ok) return;
  }
  saved = { on: false, login, base: {}, at: 0 };
  if (await sync(prefer, login)) toast.success("Settings sync is on", { id: "settings-sync", description: "Turn it on in Gear on your other computers too." });
  else toast.error("Couldn't turn on settings sync", { id: "settings-sync", description: useSettingsSync.getState().error ?? undefined });
}

export async function turnOffSync(): Promise<void> {
  await running;
  await save({ on: false, login: "", base: {}, at: 0 });
  useSettingsSync.setState({ error: null });
  toast.success("Settings sync is off", { description: `The synced copy stays in your ${github.REPO} repository on GitHub.` });
}

export function startSettingsSync(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const plan = (ms: number) => {
    if (!saved.on) return;
    clearTimeout(timer);
    timer = setTimeout(() => void sync(), ms);
  };
  // Our own writes come back as changes too; then there is nothing to send.
  const changed = async () => {
    if (saved.on && !running && !same(toItems(await collect()), knownItems(saved.base))) plan(AFTER_CHANGE_MS);
  };
  let settle: ReturnType<typeof setTimeout> | undefined;
  const onChange = () => {
    clearTimeout(settle);
    settle = setTimeout(() => void changed(), 500);
  };
  void store.get<Saved>("state").then((s) => {
    if (!s?.on || stopped) return;
    saved = s;
    useSettingsSync.setState({ on: true, login: s.login, at: s.at });
    plan(8000);
  });
  const offs = [onPreferencesChange(onChange), onCustomThemesChange(onChange), listen(SNIPPETS_CHANGED, onChange), listen(AGENTS_CHANGED, onChange)];
  const every = setInterval(() => plan(0), EVERY_MS);
  const focus = () => {
    if (Date.now() - saved.at > ON_FOCUS_MS) plan(1000);
  };
  window.addEventListener("focus", focus);
  return () => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(settle);
    clearInterval(every);
    window.removeEventListener("focus", focus);
    for (const o of offs) void o.then((f) => f());
  };
}

/** Without what only a newer Gear knows: that never shows up on this computer. */
function knownItems(items: Items): Items {
  return Object.fromEntries(changes({}, items).map((c) => [c.key, c.value]));
}

export const SYNC_ACTIONS = [
  { id: "settings.sync", label: "Settings: Sync between your computers", keywords: ["settings", "sync", "backup", "github", "cloud", "roam"], run: () => void syncNow() },
];
