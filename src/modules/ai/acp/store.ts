// The agent engine the AI panel uses, and the live session with it. "gear"
// is Gear's built-in agent (needs an API key or a local model); the others
// run Claude Code, Codex or Gemini CLI on the user's own subscription.

import { create } from "zustand";
import { app } from "@/app/appBridge";
import { native } from "@/modules/ai/lib/native";
import { type AgentId, agentDef, type EngineId, firstInstalled } from "./agents";
import { invoke } from "@tauri-apps/api/core";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { editTargets, type FileChange, originalFrom, recordWrite } from "./changes";
import { AcpClient, sliceLines } from "./client";
import { type AgentCopy, loadHistory, mergeHistory, type SavedConversation, saveHistory, storableChanges, titleFor, upsert } from "./history";
import { aiEditRestored, aiWrote, forgetAiEdit, onAiEditSettled, settleAiEdit, settledThisTurn } from "../lib/aiEdits";
import { showPlace, useFollow } from "../lib/follow";
import { claim, filesSince, hasChangesSince, noteBefore, pathKey, restoreTo, startTurn } from "../lib/checkpoints";
import { type AgentUsage, applyUpdate, type AuthMethod, autoAnswer, choicesOf, type ConfigOption, isAuthError, type ElicitationRequest, type ElicitationResponse, type Item, lastAgentText, type MessageCursor, openablePage, type PermissionOutcome, placeCursor, type PermissionRequest, type QuotaMeter, quotaMeters, signInServer, suggestedPrompt } from "./protocol";
import { useSuggestion } from "../lib/suggestPref";
import { stepTracker } from "./steering";
import { statusRows } from "./describe";
import { type BackgroundTask, readOutput, startedTask } from "./background";

const ENGINE_KEY = "gear.ai.engine";
const modeKey = (engine: EngineId) => `gear.ai.mode.${engine}`;

function savedMode(engine: EngineId): string | null {
  try {
    return localStorage.getItem(modeKey(engine));
  } catch {
    return null;
  }
}

/** The user's last pick for an agent's setting (model, effort…), applied to each new session. */
const settingKey = (engine: EngineId, id: string) => `gear.ai.setting.${engine}.${id}`;

function savedSetting(engine: EngineId, id: string): string | null {
  try {
    return localStorage.getItem(settingKey(engine, id));
  } catch {
    return null;
  }
}

// The settings and commands an agent offered last, so they can be picked
// (and "/" lists them) before its next session starts.
type Offered = { options: ConfigOption[]; commands: AgentCommand[] };
const offeredKey = (kind: keyof Offered, engine: EngineId) => `gear.ai.${kind}.${engine}`;

function known<K extends keyof Offered>(kind: K, engine: EngineId): Offered[K] {
  try {
    const list = JSON.parse(localStorage.getItem(offeredKey(kind, engine)) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function remember<K extends keyof Offered>(kind: K, engine: EngineId, list: Offered[K]) {
  try {
    localStorage.setItem(offeredKey(kind, engine), JSON.stringify(list));
  } catch {
    /* storage unavailable */
  }
}

/** The value to ask for, when the user picked one this option offers and it isn't set already. */
export function wantedSetting(o: ConfigOption, saved: string | null): string | boolean | null {
  if (saved === null || String(o.currentValue) === saved) return null;
  if (o.type === "boolean") return saved === "true" || saved === "false" ? saved === "true" : null;
  return choicesOf(o).some((c) => c.value === saved) ? saved : null;
}

function engineChosen(): boolean {
  try {
    return localStorage.getItem(ENGINE_KEY) !== null;
  } catch {
    return true;
  }
}

function savedEngine(): EngineId {
  try {
    const v = localStorage.getItem(ENGINE_KEY);
    return v === "claude" || v === "codex" || v === "gemini" ? v : "gear";
  } catch {
    return "gear";
  }
}

/**
 * Subscription first: when Gear's own agent has nothing to run on (no API
 * key, no local model), use the first installed subscription agent — Claude
 * Code, then Codex, then Gemini CLI. Returns the engine now in use, or null
 * when there's nothing installed either.
 */
export async function ensureUsableEngine(hasKeyOrLocal: boolean): Promise<EngineId | null> {
  const current = useAcpStore.getState().engine;
  if (current === "gear" && hasKeyOrLocal && !engineChosen()) {
    // Gear AI works here: remember it, so a later launch where keys fail to load keeps it.
    try {
      localStorage.setItem(ENGINE_KEY, "gear");
    } catch {
      /* storage unavailable */
    }
  }
  if (current !== "gear" || hasKeyOrLocal) return current;
  // First run only: once an engine has been chosen (by the user or by this),
  // a launch where keys didn't load must not move the user to another one.
  if (engineChosen()) return current;
  const id = await firstInstalled();
  if (id) useAcpStore.getState().setEngine(id);
  return id;
}

export type AgentCommand = { name: string; description: string; hint?: string };

export type Status = "idle" | "starting" | "working" | "signin" | "error";

interface PendingQuestion {
  id: number;
  request: ElicitationRequest;
  resolve: (r: ElicitationResponse) => void;
}

interface PendingPermission {
  id: number;
  request: PermissionRequest;
  resolve: (o: PermissionOutcome) => void;
}

export interface Queued {
  id: number;
  text: string;
  images: { mimeType: string; data: string }[];
  /** Handed to the running turn ("given" once the agent has it), but not read yet. */
  steering?: "sending" | "given";
}

interface AcpState {
  engine: EngineId;
  status: Status;
  items: Item[];
  error: string | null;
  authMethods: AuthMethod[];
  permissions: PendingPermission[];
  /** Forms the agent waits on: Claude Code's questions, or an MCP server's. */
  questions: PendingQuestion[];
  answerQuestion: (id: number, response: ElicitationResponse) => void;
  /** The message the agent guesses the user will send next, offered in the empty message box. */
  suggestion: string;
  /** Modes the agent offers (e.g. ask before edits, accept edits, plan). */
  modes: { id: string; name: string }[];
  modeId: string | null;
  /** The agent's own session settings: Claude Code's model, effort and fast mode ("mode" is shown as modes). */
  configOptions: ConfigOption[];
  /** Change one; remembered for this agent's next sessions too. */
  setConfigOption: (id: string, value: string | boolean) => void;
  /** How full the live session's context is, and its cost so far. */
  usage: AgentUsage | null;
  /** Plan limits the agent reports (Claude's 5-hour and weekly use). */
  quota: QuotaMeter[];
  /** The account the agent runs on. */
  account: string | null;
  setEngine: (e: EngineId) => void;
  send: (text: string, images?: { mimeType: string; data: string }[]) => Promise<void>;
  /**
   * Send the message at `index` again as `text`: the agent forgets it and
   * everything after (its conversation is forked from just before it), and
   * `restoreFiles` also puts the files it changed since back. False when the
   * agent can't (the caller falls back to writing it again at the end).
   */
  resendFrom: (index: number, text: string, restoreFiles: boolean) => Promise<boolean>;
  cancel: () => void;
  answer: (id: number, outcome: PermissionOutcome) => void;
  signIn: (methodId: string) => Promise<void>;
  setMode: (modeId: string) => void;
  /** Slash commands the agent offers (its built-ins and the user's own). */
  commands: AgentCommand[];
  /** Messages written while the agent was busy: read at its next step if it can, else sent in order as each turn ends. */
  queued: Queued[];
  unqueue: (id: number) => void;
  /** Stop the running turn and send this waiting message now. */
  sendQueuedNow: (id: number) => void;
  /** The agent reads messages while it works, instead of after its turn. */
  steers: boolean;
  /** The agent started a turn by itself (a background task it ran has finished). */
  autonomous: boolean;
  /** Commands the agent left running in the background in this chat. */
  background: BackgroundTask[];
  /** Forget the background commands that have ended. */
  clearBackground: () => void;
  /** Gear is quitting while the agent works: the saved chat says so. */
  noteQuit: () => void;
  /** Next mode in the agent's list (Shift+Tab, as in Claude Code). */
  cycleMode: () => void;
  reset: () => Promise<void>;
  /** Saved conversations with the agents, newest first. */
  history: SavedConversation[];
  /** The saved conversation shown read-only, or null for the live one. */
  viewing: string | null;
  /** The chat works in its own copy of the project, so chats side by side don't edit the same files. */
  copy: AgentCopy | null;
  /** Before the first message: give the chat its own copy, or go back to the project itself. */
  ownCopy: (on: boolean) => Promise<void>;
  /** Its changes were brought over: later ones are counted from `base`. */
  copyMoved: (base: string) => void;
  /** Save the current conversation and start an empty one. An agent at work in it carries on by itself. */
  newChat: () => Promise<void>;
  /** Show a saved conversation (read-only; sending continues it), or bring back one working on its own. */
  openSaved: (id: string) => Promise<void>;
  /** Chats left while their agent worked, which carry on by themselves until it is done. */
  others: OtherChat[];
  /** Start `text` in a new chat with its own copy of the project, working on its own; the chat shown stays. Its id, or null when no copy could be made. */
  startAside: (text: string, images?: { mimeType: string; data: string }[]) => Promise<string | null>;
  /** Answer `question` from a copy of the conversation, beside it: the chat isn't changed, and the agent at work in it carries on. */
  askOnTheSide: (question: string) => Promise<void>;
  /** Carry on the chat on screen in a terminal, with the agent's own command; Gear lets go of its session. */
  toTerminal: () => Promise<void>;
  /** The link to the chat on claude.ai and in the Claude app while Remote Control is on; "soon" while it waits for the turn to end. */
  remote: string | "soon" | null;
  /** Let the chat be carried on from claude.ai/code and the Claude app (Claude Code's Remote Control), or stop that. */
  remoteControl: (on: boolean, name?: string) => Promise<void>;
  /** The id of the chat on screen, once it has one. */
  shownId: () => string | null;
  /** Stop the agent in one of those. */
  stopOther: (id: string) => void;
  /** Start the agent for an empty chat on screen, so the first message doesn't wait for it. */
  warmUp: () => void;
  /** Counts the times another chat was put on screen (its status changing then is no news). */
  shownChats: number;
  /** Rename or pin a saved conversation. */
  updateSaved: (id: string, patch: Pick<SavedConversation, "title" | "renamed"> | Pick<SavedConversation, "pinned">) => void;
  /** `copyIsGone`: its own copy of the project was dealt with already. */
  deleteSaved: (id: string, copyIsGone?: boolean) => void;
  /** Add a conversation held elsewhere (a Claude Code session from the terminal). */
  adopt: (saved: SavedConversation) => void;
  /** Files the agent wrote in the live conversation, with their content from before. */
  changes: FileChange[];
  /** Put one file back as it was before the agent touched it (deleting it if the agent created it). */
  undoChange: (path: string) => Promise<void>;
  undoAllChanges: () => Promise<void>;
  /** Accept everything: stop tracking the current changes. */
  keepChanges: () => void;
  /** The file now holds `content` after a review (some changes may have been undone). */
  settleChange: (path: string, content: string) => void;
}

// What each chat holds. The store shows one chat at a time; a chat left while
// its agent works keeps running on its own, holding these itself.
const CHAT_KEYS = ["engine", "status", "items", "error", "authMethods", "permissions", "questions", "suggestion", "modes", "modeId", "configOptions", "usage", "commands", "queued", "steers", "autonomous", "background", "viewing", "changes", "copy", "remote"] as const;
type ChatSlice = Pick<AcpState, (typeof CHAT_KEYS)[number]>;
const chatKeys = new Set<string>(CHAT_KEYS);

const sliceOf = (s: AcpState): ChatSlice => Object.fromEntries(CHAT_KEYS.map((k) => [k, s[k]])) as ChatSlice;

/** An empty chat; the agent's modes and settings carry over from the one before when it's the same agent. */
function freshSlice(engine: EngineId, before?: ChatSlice): ChatSlice {
  const same = before?.engine === engine;
  return {
    engine,
    status: "idle",
    items: [],
    error: null,
    authMethods: [],
    permissions: [],
    questions: [],
    suggestion: "",
    modes: same ? before.modes : [],
    modeId: same ? before.modeId : null,
    configOptions: same ? before.configOptions : known("options", engine),
    usage: null,
    commands: same ? before.commands : known("commands", engine),
    queued: [],
    steers: same ? before.steers : false,
    autonomous: false,
    background: [],
    viewing: null,
    changes: [],
    copy: null,
    remote: null,
  };
}

function rememberEngine(engine: EngineId) {
  try {
    localStorage.setItem(ENGINE_KEY, engine);
  } catch {
    /* storage unavailable */
  }
}

/** The actions on one chat; the store's own act on the chat shown. */
type ChatActions = Pick<AcpState, "send" | "resendFrom" | "cancel" | "answer" | "answerQuestion" | "signIn" | "setMode" | "cycleMode" | "setConfigOption" | "unqueue" | "sendQueuedNow" | "clearBackground" | "noteQuit" | "reset" | "undoChange" | "undoAllChanges" | "settleChange" | "keepChanges" | "ownCopy" | "copyMoved" | "askOnTheSide" | "remoteControl">;

interface Chat extends ChatActions {
  warmUp: () => void;
  /** Its state while another chat is shown. */
  slice: ChatSlice;
  /** Its place in the history, once something was said. */
  id: () => string | null;
  title: () => string;
  /** The agent is at work in it, or waits on the user: leaving it must not stop it. */
  busy: () => boolean;
  /** Write it into the history. */
  persist: () => void;
  stop: () => Promise<void>;
  /** A file it changed was kept or undone in the editor. */
  settled: (path: string, now: string) => void;
}

/** A chat left working on its own, as the chat list shows it. */
export interface OtherChat {
  id: string;
  engine: EngineId;
  title: string;
  /** Waiting: it needs an approval or an answer. */
  state: "working" | "waiting";
}

/** What a chat working on its own has to tell the user. */
export interface OtherChatEvent {
  kind: "attention" | "finished" | "error";
  id: string;
  engine: EngineId;
  title: string;
  /** The question or approval it waits on, its last message, or the error. */
  text: string;
}

const otherChatListeners = new Set<(e: OtherChatEvent) => void>();

/** Hear about chats working on their own: one needs the user, finished or failed. */
export function onOtherChat(listener: (e: OtherChatEvent) => void): () => void {
  otherChatListeners.add(listener);
  return () => otherChatListeners.delete(listener);
}

let permissionSeq = 0;
let queueSeq = 0;
/** No word from a turn the agent began itself for this long: it is over. */
const AUTONOMOUS_QUIET_MS = 120_000;

const cwdNow = () => app().workspaceRoot() ?? null;

const promptParts = (c: AcpClient, text: string, images: { mimeType: string; data: string }[]) => [
  { type: "text", text },
  ...(c.info?.agentCapabilities?.promptCapabilities?.image ? images.map((i) => ({ type: "image", ...i })) : []),
];

type Patch = Partial<AcpState> | ((s: AcpState) => Partial<AcpState>);

export const useAcpStore = create<AcpState>((storeSet, storeGet) => {
  /** The chat on screen; its state is the store's. */
  let front: Chat;
  /** Chats left while their agent worked, until it is done. */
  const others = new Set<Chat>();
  let otherList: OtherChat[] = [];

  /** Show the chats working on their own, and tell the user when one starts waiting on them. */
  const noteOthers = () => {
    const list: OtherChat[] = [];
    for (const c of others) {
      const id = c.id();
      if (!id) continue;
      const s = c.slice;
      const state = s.permissions.length || s.questions.length ? "waiting" : "working";
      list.push({ id, engine: s.engine, title: c.title(), state });
      const was = otherList.find((o) => o.id === id);
      // Left while it waited: the user has seen that already.
      if (state === "waiting" && was && was.state !== "waiting") {
        const text = s.permissions[0]?.request.toolCall.title ?? s.questions[0]?.request.message ?? "";
        for (const l of otherChatListeners) l({ kind: "attention", id, engine: s.engine, title: c.title(), text });
      }
    }
    const same = list.length === otherList.length && list.every((o, i) => o.id === otherList[i].id && o.state === otherList[i].state && o.title === otherList[i].title);
    otherList = list;
    if (!same) storeSet({ others: list });
  };

  /** Put the shown chat aside (still working if its agent is) and show `next`, or an empty chat. */
  const leaveFront = (next: Chat | null, engine: EngineId, extra: Partial<ChatSlice> = {}) => {
    const prev = front;
    prev.persist();
    prev.slice = sliceOf(storeGet());
    const busy = prev.busy();
    if (next) {
      others.delete(next);
      front = next;
      rememberEngine(next.slice.engine);
      storeSet(next.slice);
    } else {
      front = makeChat();
      storeSet({ ...freshSlice(engine, prev.slice), ...extra });
    }
    storeSet((s) => ({ shownChats: s.shownChats + 1 }));
    if (busy) others.add(prev);
    else void prev.stop();
    noteOthers();
  };

  function makeChat(): Chat {
    // The live connection is kept outside React state: it is not serialisable.
    let client: AcpClient | null = null;
    let sessionId: string | null = null;
    let sessionCwd: string | null = null;
    // The conversation's identity in the history.
    let conversationId: string | null = null;
    let conversationStarted = 0;
    // While an earlier session loads, the agent replays its history: the saved
    // transcript is already on screen, so those updates are dropped.
    let replaying = false;
    // Carried on in a terminal meanwhile: the replay is the conversation, not what Gear saved.
    let replayed: Item[] | null = null;
    let resumed = false;
    // The edited message's place in the conversation, for the message sent instead of it.
    let inheritedCursor: MessageCursor | undefined;
    // A prompt Gear sent is running; updates outside one are a turn the agent began itself.
    let prompting = false;
    // Messages being sent (a chat working on its own is done once none is).
    let sending = 0;
    // Ends a turn the agent began itself if its end never comes.
    let autonomousQuiet: ReturnType<typeof setTimeout> | undefined;
    // Follows the output files of background commands while any runs.
    let backgroundPoll: ReturnType<typeof setInterval> | undefined;
    // The name the agent gave the conversation, if it names them.
    let agentTitle: string | null = null;
    // The reply to a command Gear sends the agent itself, kept out of the chat while it comes.
    let capture: string | null = null;
    // Remote Control asked for while a turn ran: turned on or off once it ends.
    let remoteWanted: { on: boolean; name?: string } | null = null;
    // Sign-in pages the user opened for the agent, by elicitation id: what they were for.
    const signingIn = new Map<string, string>();
    // Questions asked on the side: sessions forked from this one, by their id.
    const sides = new Map<string, (update: Parameters<typeof applyUpdate>[1]) => void>();
    const step = stepTracker();

    const chat = {} as Chat;
    const shown = () => front === chat;
    // Shown, the chat's state is the store's; otherwise it keeps its own.
    const get = (): AcpState => (shown() ? storeGet() : { ...storeGet(), ...chat.slice, ...actions });
    const set = (p: Patch) => {
      if (shown()) return storeSet(p);
      const patch = typeof p === "function" ? p(get()) : p;
      const mine: Record<string, unknown> = {};
      const rest: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(patch)) (chatKeys.has(k) ? mine : rest)[k] = v;
      chat.slice = { ...chat.slice, ...(mine as Partial<ChatSlice>) };
      if (Object.keys(rest).length) storeSet(rest as Partial<AcpState>);
      if (others.has(chat)) noteOthers();
    };

    /** Where the agent works: the chat's own copy, else the project. */
    const workFolder = () => get().copy?.root ?? cwdNow();
    let makingCopy = false;

    const abs = (path: string): string => {
      if (/^([a-zA-Z]:)?[\\/]/.test(path)) return path;
      const root = sessionCwd ?? workFolder() ?? "";
      return `${root.replace(/[\\/]+$/, "")}/${path}`;
    };

    /** Write the conversation into the history (nothing to save until the user said something). */
    const persist = () => {
      const { items, engine, viewing, changes, copy } = get();
      // Reading an earlier chat: only its change list (undo, keep) and its copy (brought over) can move.
      if (viewing) {
        const history = get().history.map((c) => (c.id === viewing ? { ...c, changes: storableChanges(changes), ...(copy ? { copy } : {}) } : c));
        saveHistory(history);
        set({ history });
        return;
      }
      if (!items.some((i) => i.kind === "user")) return;
      conversationId ??= `c-${Date.now().toString(36)}`;
      if (!conversationStarted) conversationStarted = Date.now();
      const history = upsert(get().history, { id: conversationId, agent: engine, title: agentTitle ?? titleFor(items), cwd: sessionCwd ?? copy?.root ?? cwdNow(), startedAt: conversationStarted, updatedAt: Date.now(), items, sessionId: sessionId ?? undefined, changes: storableChanges(changes), ...(copy ? { copy } : {}) });
      saveHistory(history);
      set({ history });
    };
    const persistSoon = () => setTimeout(persist, 300);
    const setOptions = (configOptions: ConfigOption[]) => {
      set({ configOptions });
      remember("options", get().engine, configOptions);
    };
    const startFresh = () => {
      resumed = false;
      baselines.clear();
      toolPaths.clear();
      conversationId = null;
      conversationStarted = 0;
      agentTitle = null;
    };

    /** Text content on disk; null when missing, undefined when binary or too large. */
    const readText = async (path: string): Promise<string | null | undefined> => {
      try {
        const r = await native.readFile(path);
        return r.kind === "text" ? r.content : undefined;
      } catch {
        return null;
      }
    };
    // Agents like Claude Code edit files with their own tools, not through
    // writeTextFile: snapshot the files a tool call names when it's announced,
    // and record the change once it completes.
    const baselines = new Map<string, Promise<string | null | undefined>>();
    // Content before this turn's first edit, per file (for checkpoints and Rewind).
    const turnBefore = new Map<string, Promise<string | null | undefined>>();
    const toolPaths = new Map<string, string[]>();
    const trackToolCall = (t: { toolCallId?: string; kind?: string | null; status?: string | null; content?: unknown[] | null; locations?: { path: string }[] | null }) => {
      const id = t.toolCallId ?? "";
      for (const target of editTargets(t)) {
        const path = abs(target.path);
        if (claim(path)) {
          turnBefore.set(path, readText(path).then((disk) => {
            if (disk === undefined) return undefined;
            const before = originalFrom(disk, target);
            noteBefore(path, before);
            return before;
          }));
        }
        if (!baselines.has(path) && !get().changes.some((c) => c.path === path))
          baselines.set(path, readText(path).then((disk) => (disk === undefined ? undefined : originalFrom(disk, target))));
        const known = toolPaths.get(id) ?? [];
        if (!known.includes(path)) toolPaths.set(id, [...known, path]);
      }
      // Following the agent through the files: only the chat on screen leads.
      const seen = t.locations?.find((l) => l.path);
      if (seen && shown() && useFollow.getState().on) showPlace(abs(seen.path), (seen as { line?: number | null }).line ?? undefined);
      if (t.status !== "completed") return;
      const paths = toolPaths.get(id) ?? [];
      toolPaths.delete(id);
      for (const path of paths) {
        void (async () => {
          const original = await baselines.get(path);
          const now = await readText(path);
          if (original === undefined || now === undefined) return;
          // Into Rewind's timeline too, which otherwise only sees Gear's own writes.
          const before = await turnBefore.get(path);
          const root = sessionCwd ?? cwdNow();
          if (root && before !== undefined && now !== null && before !== now)
            // Forward slashes, as the editor saves them: Rewind matches a file's history by path.
            void invoke("fs_record_external_edit", { path: path.replace(/\\/g, "/"), before, after: now, source: "agent", workspaceRoot: root }).catch(() => {});
          const tracked = get().changes.some((c) => c.path === path);
          if (now === null) aiEditRestored(path, null);
          else if (before !== undefined) aiWrote(path, settledThisTurn(path) ?? before, now, "agent");
          if (!tracked && original === now) return;
          set((s) => ({ changes: recordWrite(s.changes, path, original, now ?? "") }));
        })();
      }
    };

    const handlers = {
      onUpdate: (sid: string, update: Parameters<typeof applyUpdate>[1]) => {
        sides.get(sid)?.(update);
        if (replaying && replayed && sid === sessionId) replayed = applyUpdate(replayed, update);
        if (replaying || sid !== sessionId) return;
        if (capture !== null) {
          if (update.sessionUpdate === "agent_message_chunk") {
            const c = (update as { content?: { type?: string; text?: string } }).content;
            if (c?.type === "text") capture += c.text ?? "";
          }
          if (update.sessionUpdate === "agent_message_chunk" || update.sessionUpdate === "user_message_chunk" || update.sessionUpdate === "cursor_update") return;
        }
        // A message written on claude.ai or in the Claude app: its turn is work, like one Gear asked for.
        const fromElsewhere = !prompting && update.sessionUpdate === "user_message_chunk";
        if (fromElsewhere && get().status === "idle") {
          step.reset();
          set({ status: "working", autonomous: true });
        }
        // Claude Code wakes up by itself when a command it left running in the
        // background finishes. Show that turn as work, like one Gear asked for.
        if (!prompting && get().status === "idle" && /^(agent_message_chunk|agent_thought_chunk|tool_call)$/.test(update.sessionUpdate)) {
          step.reset();
          set((s) => ({ status: "working", autonomous: true, items: [...s.items, { kind: "notice", tone: "info", text: `${agentDef(get().engine as AgentId).name} carried on by itself: something it left running has finished.` }] }));
        }
        if (get().autonomous) {
          clearTimeout(autonomousQuiet);
          autonomousQuiet = setTimeout(() => endAutonomous(), AUTONOMOUS_QUIET_MS);
          // Each turn ends with its cost.
          if (update.sessionUpdate === "usage_update" && (update as { cost?: unknown }).cost) setTimeout(() => endAutonomous(), 0);
        }
        if (step.begins(update)) showRead();
        if (fromElsewhere)
          // Its own message, not more of the one Gear sent before it.
          set((s) => {
            const last = s.items[s.items.length - 1];
            if (last?.kind === "user" && last.remote) return { items: applyUpdate(s.items, update) };
            return { items: [...s.items, ...applyUpdate([], update).map((x) => (x.kind === "user" ? { ...x, remote: true } : x))] };
          });
        else set((s) => ({ items: applyUpdate(s.items, update) }));
        if (update.sessionUpdate === "cursor_update") set((s) => ({ items: placeCursor(s.items, update as { cursorId?: unknown }, sid) }));
        if (update.sessionUpdate === "prompt_suggestions_update") set({ suggestion: suggestedPrompt(update as { suggestions?: unknown }) });
        if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") trackToolCall(update as Parameters<typeof trackToolCall>[0]);
        const started = update.sessionUpdate === "tool_call_update" ? startedTask(update) : null;
        if (started && !get().background.some((b) => b.id === started.id)) {
          const id = (update as { toolCallId?: string }).toolCallId;
          const tool = get().items.find((i) => i.kind === "tool" && i.id === id);
          const command = tool?.kind === "tool" ? tool.title : started.id;
          set((s) => ({ background: [...s.background, { ...started, command, startedAt: Date.now(), exit: null, last: "" }] }));
          followBackground();
        }
        const u = update as { sessionUpdate: string; currentModeId?: string; availableCommands?: { name: string; description?: string; input?: { hint?: string } | null }[] };
        if (u.sessionUpdate === "current_mode_update" && u.currentModeId) set({ modeId: u.currentModeId });
        if (u.sessionUpdate === "available_commands_update" && Array.isArray(u.availableCommands)) {
          const commands = u.availableCommands.map((c) => ({ name: c.name, description: c.description ?? "", hint: c.input?.hint ?? undefined }));
          set({ commands });
          remember("commands", get().engine, commands);
        }
        const x = update as { sessionUpdate: string; configOptions?: ConfigOption[]; used?: number; size?: number; cost?: AgentUsage["cost"]; title?: string | null };
        if (x.sessionUpdate === "config_option_update" && Array.isArray(x.configOptions)) setOptions(x.configOptions);
        if (x.sessionUpdate === "usage_update" && typeof x.used === "number" && typeof x.size === "number")
          set((s) => ({ usage: { used: x.used as number, size: x.size as number, cost: x.cost ?? s.usage?.cost ?? null } }));
        if (x.sessionUpdate === "session_info_update" && typeof x.title === "string" && x.title.trim()) {
          agentTitle = x.title.trim();
          persistSoon();
        }
      },
      onQuota: (params: unknown) => {
        const quota = quotaMeters(params);
        if (quota.length) set({ quota });
      },
      onAccount: (account: string) => set({ account }),
      ideRoot: () => sessionCwd ?? cwdNow(),
      suggestions: () => useSuggestion.getState().on,
      onPermission: (request: PermissionRequest) =>
        // A question on the side only looks.
        sides.has(request.sessionId)
          ? Promise.resolve(autoAnswer(request.options, false))
          : new Promise<PermissionOutcome>((resolve) => {
              trackToolCall({ ...request.toolCall, status: null });
              const id = ++permissionSeq;
              set((s) => ({ permissions: [...s.permissions, { id, request, resolve }] }));
            }),
      onElicitation: (request: ElicitationRequest) =>
        sides.has(request.sessionId) || (request.mode === "url" && !openablePage(request.url))
          ? Promise.resolve<ElicitationResponse>({ action: "decline" })
          : new Promise<ElicitationResponse>((resolve) => {
              const id = ++permissionSeq;
              set((s) => ({ questions: [...s.questions, { id, request, resolve }] }));
            }),
      onElicitationDone: (elicitationId: string) => {
        // Done before the user got to it (signed in some other way): nothing to open any more.
        for (const q of get().questions) if (q.request.elicitationId === elicitationId) q.resolve({ action: "cancel" });
        set((s) => ({ questions: s.questions.filter((q) => q.request.elicitationId !== elicitationId) }));
        const what = signingIn.get(elicitationId);
        if (what === undefined) return;
        signingIn.delete(elicitationId);
        void import("sonner").then(({ toast }) => toast.success(what ? `Signed in to ${what}` : "Done in the browser", { id: elicitationId, duration: 4000 }));
      },
      readTextFile: async (path: string, line?: number | null, limit?: number | null) => {
        const r = await native.readFile(abs(path));
        if (r.kind !== "text") throw new Error(r.kind === "binary" ? `${path} is not a text file` : `${path} is too large to read`);
        return sliceLines(r.content, line, limit);
      },
      writeTextFile: async (path: string, content: string, sid: string) => {
        if (sides.has(sid)) throw new Error("A question on the side doesn't change files");
        const full = abs(path);
        const tracked = get().changes.some((c) => c.path === full);
        let original: string | null | undefined = null;
        if (!tracked) {
          try {
            const r = await native.readFile(full);
            // Binary or huge files can't be shown or restored as text: not tracked.
            original = r.kind === "text" ? r.content : undefined;
          } catch {
            original = null; // doesn't exist yet: the agent is creating it
          }
        }
        await native.writeFile(full, content, "agent", "agent");
        if (tracked || original !== undefined) set((s) => ({ changes: recordWrite(s.changes, full, original ?? null, content) }));
      },
      onExit: () => {
        // Answer any open questions so nothing waits on a dead process.
        for (const p of get().permissions) p.resolve({ outcome: "cancelled" });
        for (const q of get().questions) q.resolve({ action: "cancel" });
        client = null;
        sessionId = null;
        set((s) => ({ permissions: [], questions: [], suggestion: "", status: s.status === "working" || s.status === "starting" ? "error" : s.status }));
        settleAway();
      },
    };

    /** Continue a saved session; false when the agent can't (the caller starts a new one). */
    // Started ahead of the first message (see warmUp), not shown as starting.
    let warming: Promise<boolean> | null = null;
    // The saved chat whose session that reopened.
    let warmedFor: string | null = null;

    const resumeSession = async (saved: SavedConversation, quiet = false): Promise<boolean> => {
      const engine = get().engine;
      if (engine === "gear" || !saved.sessionId || saved.agent !== engine) return false;
      // Reopened ahead of time: carry on with it.
      if (warming && !quiet) {
        set({ status: "starting", error: null });
        await warming;
      }
      if (warmedFor === saved.id && client?.alive && sessionId === saved.sessionId) return true;
      await stopClient();
      if (!quiet) set({ status: "starting", error: null });
      const c = new AcpClient(agentDef(engine), handlers);
      client = c;
      try {
        const info = await c.start(saved.cwd);
        set({ steers: c.canSteer });
        if (!info.agentCapabilities?.loadSession) {
          await stopClient();
          return false;
        }
        replaying = true;
        replayed = saved.inTerminal ? [] : null;
        sessionId = saved.sessionId;
        sessionCwd = saved.cwd;
        const s = await c.loadSession(saved.sessionId, saved.cwd ?? ".");
        const told = replayed as Item[] | null;
        if (told?.some((i) => i.kind === "user")) {
          set({ items: [...told, { kind: "notice", tone: "info", text: "Carried on in the terminal up to here." }] });
          const history = get().history.map((h) => (h.id === saved.id ? { ...h, inTerminal: undefined, items: get().items } : h));
          saveHistory(history);
          set({ history });
        }
        set({ modes: s?.modes?.availableModes.map((m) => ({ id: m.id, name: m.name })) ?? get().modes, modeId: s?.modes?.currentModeId ?? get().modeId, authMethods: [] });
        if (s?.configOptions) setOptions(s.configOptions);
        return true;
      } catch {
        sessionId = null;
        sessionCwd = null;
        await stopClient();
        return false;
      } finally {
        replaying = false;
        replayed = null;
      }
    };

    /**
     * Starts the agent and a session in the current workspace when needed.
     * `quiet`: ahead of time, so nothing shows, and a failure is left for
     * the first message to meet and explain.
     */
    const ensureSession = async (quiet = false): Promise<boolean> => {
      const engine = get().engine;
      if (engine === "gear") return false;
      // Already on its way: the message waits for it rather than starting over.
      if (warming && !quiet) {
        set({ status: "starting", error: null });
        await warming;
      }
      // A resumed session keeps the folder it was started in.
      if (client?.alive && sessionId && resumed) return true;
      const cwd = workFolder();
      if (client?.alive && sessionId && sessionCwd === cwd) return true;
      await stopClient();
      if (!quiet) set({ status: "starting", error: null });
      const c = new AcpClient(agentDef(engine), handlers);
      client = c;
      try {
        const info = await c.start(cwd);
        set({ steers: c.canSteer });
        try {
          const s = await c.newSession(cwd ?? ".");
          sessionId = s.sessionId;
          sessionCwd = cwd;
          set({ modes: s.modes?.availableModes.map((m) => ({ id: m.id, name: m.name })) ?? [], modeId: s.modes?.currentModeId ?? null, authMethods: [] });
          // Start in the mode the user last picked for this agent.
          const preferred = savedMode(engine);
          if (preferred && preferred !== s.modes?.currentModeId && s.modes?.availableModes.some((m) => m.id === preferred)) {
            await c.setMode(s.sessionId, preferred).then(() => set({ modeId: preferred }), () => {});
          }
          // And with the model, effort… last picked.
          let options = s.configOptions ?? [];
          for (const o of options.filter((x) => x.id !== "mode")) {
            const value = wantedSetting(o, savedSetting(engine, o.id));
            if (value !== null) options = (await c.setConfigOption(s.sessionId, o.id, value).catch(() => null)) ?? options;
          }
          setOptions(options);
          return true;
        } catch (e) {
          if (isAuthError(e) && !quiet) {
            set({ status: "signin", authMethods: info.authMethods ?? [], error: null });
            return false;
          }
          throw e;
        }
      } catch (e) {
        if (!quiet) set({ status: "error", error: e instanceof Error ? e.message : String(e) });
        if (client === c) await stopClient();
        return false;
      }
    };

    /** Start the agent before the first message, so it answers without the wait. */
    const warmUp = () => {
      const s = get();
      if (warming || client || s.engine === "gear" || s.status !== "idle") return;
      // An earlier chat on screen: its session is reopened, ready to carry on.
      const saved = s.viewing ? s.history.find((h) => h.id === s.viewing) : undefined;
      if (saved) {
        // Reopened now, it would miss what the terminal still adds.
        if (!saved.sessionId || saved.agent !== s.engine || saved.inTerminal) return;
        warming = resumeSession(saved, true)
          .then((ok) => {
            warmedFor = ok ? saved.id : null;
            return ok;
          })
          .finally(() => {
            warming = null;
          });
        return;
      }
      if (s.viewing || s.items.length) return;
      warming = ensureSession(true).finally(() => {
        warming = null;
      });
    };

    /** Hand a waiting message to the running turn. It stays in the queue until the agent reads it. */
    const steer = async (q: Queued) => {
      const c = client;
      const mark = (steering: Queued["steering"]) => set((s) => ({ queued: s.queued.map((x) => (x.id === q.id ? { ...x, steering } : x)) }));
      if (!c?.canSteer || !sessionId) return;
      mark("sending");
      step.handedOver();
      // Not taken: it goes when the turn ends, like any other.
      const taken = await c.steer(sessionId, promptParts(c, q.text, q.images)).catch(() => false);
      mark(taken ? "given" : undefined);
    };

    /** The agent has read what it was handed: it belongs to the conversation now. */
    const showRead = () => {
      const read = get().queued.filter((q) => q.steering);
      if (!read.length) return;
      set((s) => ({ queued: s.queued.filter((q) => !read.includes(q)), items: [...s.items, ...read.map((q): Item => ({ kind: "user", text: q.text, checkpoint: startTurn() }))] }));
      persistSoon();
    };

    /** Reads the output of each background command still running, until none is. */
    const followBackground = () => {
      if (backgroundPoll) return;
      backgroundPoll = setInterval(() => {
        const running = get().background.filter((b) => b.exit === null);
        if (!running.length) {
          clearInterval(backgroundPoll);
          backgroundPoll = undefined;
          // The agent usually carries on once they end; if it doesn't, a chat on its own is done.
          setTimeout(settleAway, 10_000);
          return;
        }
        for (const b of running) {
          void native
            .readFile(b.path)
            .then((r) => {
              if (r.kind !== "text") return;
              const { exit, last } = readOutput(r.content);
              if (exit !== b.exit || last !== b.last) set((s) => ({ background: s.background.map((x) => (x.id === b.id ? { ...x, exit, last } : x)) }));
            })
            .catch(() => {});
        }
      }, 2000);
    };

    /** A turn the agent began itself is over: save, and send what waited for it. */
    const endAutonomous = () => {
      clearTimeout(autonomousQuiet);
      if (!get().autonomous) return;
      showRead();
      set((s) => ({ autonomous: false, status: s.status === "working" ? "idle" : s.status, queued: s.queued.map((q) => ({ ...q, steering: undefined })) }));
      persist();
      const next = get().status === "idle" ? get().queued[0] : undefined;
      if (next) {
        set((s) => ({ queued: s.queued.filter((q) => q.id !== next.id) }));
        setTimeout(() => void get().send(next.text, next.images), 0);
      } else remoteAfterTurn();
      setTimeout(settleAway, 0);
    };

    const stopClient = async () => {
      clearTimeout(autonomousQuiet);
      prompting = false;
      const c = client;
      client = null;
      sessionId = null;
      sessionCwd = null;
      remoteWanted = null;
      if (get().remote) set({ remote: null });
      if (c) await c.stop();
    };

    /** Remote Control asked for while the agent worked: now that it's done. */
    const remoteAfterTurn = () => {
      const want = remoteWanted;
      if (!want || get().status !== "idle" || get().autonomous) return;
      remoteWanted = null;
      void actions.remoteControl(want.on, want.name);
    };

    const busy = () => {
      // A message on its way (the agent may still be starting).
      if (sending > 0) return true;
      if (!client?.alive) return false;
      const s = get();
      return s.status === "working" || s.status === "starting" || s.permissions.length > 0 || s.questions.length > 0 || s.queued.length > 0 || s.autonomous || s.background.some((b) => b.exit === null);
    };

    /** A chat working on its own is done: saved, its agent stopped, and the user told. */
    const settleAway = () => {
      if (shown() || !others.has(chat) || sending > 0 || busy()) return;
      others.delete(chat);
      persist();
      const s = chat.slice;
      const id = conversationId;
      if (id) {
        const failed = s.status === "error" || s.status === "signin";
        const text = failed ? (s.error ?? "") : lastAgentText(s.items);
        for (const l of otherChatListeners) l({ kind: failed ? "error" : "finished", id, engine: s.engine, title: chat.title(), text });
      }
      void stopClient();
      noteOthers();
    };

    const actions: ChatActions = {
      setConfigOption: (id, value) => {
        try {
          localStorage.setItem(settingKey(get().engine, id), String(value));
        } catch {
          /* storage unavailable */
        }
        // Shown at once; the agent's answer (or the next session) settles it.
        setOptions(get().configOptions.map((o) => (o.id === id ? { ...o, currentValue: value } : o)));
        if (client && sessionId)
          void client.setConfigOption(sessionId, id, value).then(
            (options) => options && setOptions(options),
            (e) => set((s) => ({ items: [...s.items, { kind: "notice", tone: "error", text: `Couldn't change that setting: ${e instanceof Error ? e.message : String(e)}` }] })),
          );
      },
      send: async (text, images = []) => {
        sending++;
        try {
          await sendNow(text, images);
        } finally {
          sending--;
          setTimeout(settleAway, 0);
        }
      },
      resendFrom: async (index, text, restoreFiles) => {
        const s = get();
        const item = s.items[index];
        if (item?.kind !== "user" || s.viewing || s.status === "working" || s.status === "starting" || !client?.alive || !sessionId) return false;
        // The first message has nothing before it to keep: a new session.
        const first = !s.items.slice(0, index).some((x) => x.kind === "user");
        if (!first && !item.cursor) return false;
        const c = client;
        set({ status: "starting", error: null });
        let next: Awaited<ReturnType<AcpClient["newSession"]>>;
        try {
          const cwd = sessionCwd ?? cwdNow() ?? ".";
          next = item.cursor && !first ? await c.forkSession(item.cursor.sessionId, cwd, item.cursor.id) : await c.newSession(cwd);
        } catch (e) {
          set({ status: "idle", error: null });
          const { toast } = await import("sonner");
          toast.error(`${agentDef(s.engine as AgentId).name} couldn't go back to that message`, { description: e instanceof Error ? e.message : String(e) });
          return false;
        }
        if (restoreFiles && item.checkpoint !== undefined && hasChangesSince(item.checkpoint)) {
          const files = filesSince(item.checkpoint);
          await restoreTo(item.checkpoint);
          for (const f of files) {
            baselines.delete(f.path);
            if (f.content === null) set((x) => ({ changes: x.changes.filter((ch) => ch.path !== f.path || ch.original !== null) }));
            else actions.settleChange(f.path, f.content);
          }
        }
        sessionId = next.sessionId;
        if (next.modes) set({ modes: next.modes.availableModes.map((m) => ({ id: m.id, name: m.name })), modeId: next.modes.currentModeId });
        if (next.configOptions) setOptions(next.configOptions);
        inheritedCursor = first ? undefined : item.cursor;
        set({ status: "idle", items: s.items.slice(0, index), usage: null });
        await actions.send(text);
        return true;
      },
      clearBackground: () => set((s) => ({ background: s.background.filter((b) => b.exit === null) })),
      noteQuit: () => {
        if (get().status !== "working" && get().status !== "starting") return;
        const name = agentDef(get().engine as AgentId).name;
        set((s) => ({ items: [...s.items, { kind: "notice", tone: "info", text: `Gear was closed while ${name} was working, so it stopped here. Send a message to carry on.` }] }));
        persist();
      },
      sendQueuedNow: (id) => {
        const q = get().queued.find((x) => x.id === id);
        if (!q) return;
        // The end of a turn sends the first one waiting.
        set((s) => ({ queued: [q, ...s.queued.filter((x) => x.id !== id)] }));
        if (get().status === "working") actions.cancel();
        else if (get().status !== "starting") {
          actions.unqueue(id);
          void actions.send(q.text, q.images);
        }
      },
      unqueue: (id) => set((s) => ({ queued: s.queued.filter((q) => q.id !== id) })),
      cancel: () => {
        if (client && sessionId) client.cancel(sessionId);
        for (const p of get().permissions) p.resolve({ outcome: "cancelled" });
        for (const q of get().questions) q.resolve({ action: "cancel" });
        set({ permissions: [], questions: [], suggestion: "" });
        // No prompt of Gear's to end: the turn is over once stopped.
        if (get().autonomous) setTimeout(() => endAutonomous(), 1500);
      },
      answerQuestion: (id, response) => {
        const q = get().questions.find((x) => x.id === id);
        if (!q) return;
        q.resolve(response);
        set((s) => ({ questions: s.questions.filter((x) => x.id !== id) }));
        const page = q.request.mode === "url" ? q.request.elicitationId : undefined;
        if (page && response.action === "accept") {
          // The page is open in the browser: say so until the agent reports the sign-in done (it gives up after 10 minutes).
          const what = signInServer(q.request.message) ?? "";
          signingIn.set(page, what);
          void import("sonner").then(({ toast }) => toast.loading(what ? `Sign in to ${what} in your browser` : "Finish in your browser", { id: page, duration: 10 * 60_000 }));
          setTimeout(() => {
            if (signingIn.delete(page)) void import("sonner").then(({ toast }) => toast.dismiss(page));
          }, 10 * 60_000);
        }
      },
      answer: (id, outcome) => {
        const p = get().permissions.find((x) => x.id === id);
        if (!p) return;
        p.resolve(outcome);
        set((s) => ({ permissions: s.permissions.filter((x) => x.id !== id) }));
      },
      signIn: async (methodId) => {
        if (!client) return;
        set({ status: "starting" });
        try {
          await client.authenticate(methodId);
          await stopClient();
          set({ status: "idle", authMethods: [] });
        } catch (e) {
          set({ status: "signin", error: e instanceof Error ? e.message : String(e) });
        }
      },
      setMode: (modeId) => {
        try {
          localStorage.setItem(modeKey(get().engine), modeId);
        } catch {
          /* storage unavailable */
        }
        if (client && sessionId) void client.setMode(sessionId, modeId).then(() => set({ modeId }));
        else set({ modeId });
      },
      cycleMode: () => {
        // Like Claude Code, Shift+Tab never lands on a mode that skips every
        // permission prompt; that one is picked from the menu on purpose.
        const { modeId } = get();
        const modes = get().modes.filter((m) => !/bypass/i.test(m.id) || m.id === modeId);
        if (modes.length < 2) return;
        const i = modes.findIndex((m) => m.id === modeId);
        const next = modes[(i + 1) % modes.length];
        actions.setMode(next.id === modeId ? modes[0].id : next.id);
      },
      reset: async () => {
        await stopClient();
        startFresh();
        // A copy stays with the conversation it was made for.
        set({ status: "idle", items: [], error: null, permissions: [], questions: [], suggestion: "", authMethods: [], viewing: null, changes: [], queued: [], usage: null, autonomous: false, background: [], copy: null });
      },
      undoChange: async (path) => {
        const c = get().changes.find((x) => x.path === path);
        if (!c) return;
        if (c.original === null) await invoke("fs_delete", { path, workspace: currentWorkspaceEnv() });
        else await native.writeFile(path, c.original, "user");
        forgetAiEdit(path);
        baselines.delete(path);
        set((s) => ({ changes: s.changes.filter((x) => x.path !== path) }));
        persist();
      },
      undoAllChanges: async () => {
        for (const c of get().changes) await actions.undoChange(c.path);
      },
      settleChange: (path, content) => {
        set((s) => ({ changes: s.changes.filter((c) => c.path !== path || c.original !== content).map((c) => (c.path === path ? { ...c, current: content } : c)) }));
        persist();
      },
      keepChanges: () => {
        baselines.clear();
        for (const c of get().changes) settleAiEdit(c.path);
        set({ changes: [] });
        persist();
      },
      ownCopy: async (on) => {
        const s = get();
        if (s.engine === "gear" || s.viewing || s.items.length || on === !!s.copy || makingCopy) return;
        const wt = await import("../lib/worktreeAgent");
        if (on) {
          const root = cwdNow();
          if (!root) return;
          makingCopy = true;
          const { toast } = await import("sonner");
          const t = toast.loading("Making a copy of the project…");
          try {
            const made = await wt.makeCopy(root, agentDef(s.engine as AgentId).name);
            toast.dismiss(t);
            if (!made?.copy || !made.root) return;
            // Something was sent meanwhile: it went to the project itself.
            if (get().items.length) return void wt.deleteCopy(made.copy);
            set({ copy: { ...made.copy, root: made.root } });
          } finally {
            makingCopy = false;
          }
        } else {
          const copy = s.copy;
          set({ copy: null });
          if (copy) void wt.deleteCopy(copy);
        }
        // Started ahead of time in the other folder: start again where it works now.
        if (warming) await warming;
        if (client && sessionCwd !== workFolder() && !get().items.length) {
          await stopClient();
          warmUp();
        }
      },
      copyMoved: (base) => {
        const copy = get().copy;
        if (!copy) return;
        set({ copy: { ...copy, base } });
        persist();
      },
      remoteControl: async (on, name) => {
        const s = get();
        const def = agentDef(s.engine as AgentId);
        const { toast } = await import("sonner");
        if (s.engine !== "claude") return void toast.info(`${def.name} has no Remote Control.`);
        if (s.viewing) return void toast.info("Write in this chat first", { description: "Remote Control connects the chat that is running." });
        if (on === (s.remote !== null && s.remote !== "soon") && !name) {
          remoteWanted = null;
          return;
        }
        // Claude Code takes it only between turns.
        if (s.status === "working" || s.status === "starting" || s.autonomous) {
          remoteWanted = { on, name };
          set({ remote: on ? "soon" : s.remote === "soon" ? null : s.remote });
          return;
        }
        if (s.remote === "soon") set({ remote: null });
        if (!(await ensureSession()) || !client || !sessionId) return;
        const c = client;
        capture = "";
        prompting = true;
        let reply = "";
        try {
          await c.prompt(sessionId, [{ type: "text", text: on ? `/remote-control${name ? ` ${name}` : ""}` : "/remote-control off" }]);
          reply = capture ?? "";
        } catch (e) {
          reply = e instanceof Error ? e.message : String(e);
        } finally {
          capture = null;
          prompting = false;
        }
        const url = /https:\/\/\S+/.exec(reply)?.[0]?.replace(/[).,]+$/, "");
        if (on && url) set({ remote: url });
        else if (!on && /\boff\b/i.test(reply)) set({ remote: null });
        else toast.error(on ? "Remote Control didn't start" : "Remote Control didn't stop", { description: reply.trim() || `${def.name} didn't answer.` });
      },
      askOnTheSide: async (question) => {
        if (warming) await warming;
        const s = get();
        const name = agentDef(s.engine as AgentId).name;
        const c = client;
        const from = sessionId;
        // Saved now, so the answer has a chat to show beside.
        if (!conversationId && !s.viewing) persist();
        const key = conversationId ?? s.viewing;
        if (!c?.alive || !from || !key || !s.items.some((i) => i.kind === "user")) {
          const { toast } = await import("sonner");
          toast.info(`Ask on the side once ${name} has started on something here.`);
          return;
        }
        const { runAside } = await import("../lib/aside");
        await runAside(key, question, async (put, signal) => {
          // All of the conversation so far, also while a turn runs, in a session of its own.
          const fork = await c.forkSession(from, sessionCwd ?? workFolder() ?? ".");
          const sid = fork.sessionId;
          let items: Item[] = [];
          sides.set(sid, (u) => {
            items = applyUpdate(items, u);
            put(lastAgentText(items));
          });
          const stop = () => c.cancel(sid);
          signal.addEventListener("abort", stop);
          try {
            // Not the chat's "don't ask" mode: whatever would change something is asked, and refused.
            const modes = fork.modes;
            if (modes && modes.currentModeId !== "default" && modes.availableModes.some((m) => m.id === "default")) await c.setMode(sid, "default").catch(() => {});
            await c.prompt(sid, [{ type: "text", text: `${SIDE_NOTE}\n\n${question}` }]);
            return lastAgentText(items);
          } finally {
            signal.removeEventListener("abort", stop);
            sides.delete(sid);
            void c.closeSession(sid).then(() => (s.engine === "claude" ? invoke("claude_session_forget", { id: sid }) : null)).catch(() => {});
          }
        });
      },
    };

    /** Said with the first message in a copy, so the agent keeps to it. */
    const inCopy = (text: string) => {
      const copy = get().copy;
      if (!copy || get().items.filter((i) => i.kind === "user").length !== 1) return text;
      return `<note>You work in your own copy of the project, a git worktree at ${copy.folder}, so other agents and the user aren't disturbed. Stay inside it. The user brings your changes over after looking at them: don't merge, push, or touch the original folder ${copy.repo}.</note>\n\n${text}`;
    };

    const sendNow = async (text: string, images: { mimeType: string; data: string }[]) => {
      // Claude Code has no /status outside its terminal: Gear answers it.
      if (/^\/status\s*$/i.test(text.trim()) && !get().commands.some((c) => c.name === "status")) {
        const s = get();
        const def = agentDef(s.engine as AgentId);
        const rows = statusRows({
          agent: client?.info?.agentInfo?.title ?? def.name,
          version: client?.info?.agentInfo?.version ?? null,
          account: s.account,
          options: s.configOptions,
          mode: s.modes.find((m) => m.id === s.modeId)?.name ?? null,
          folder: sessionCwd ?? cwdNow(),
          sessionId: client?.alive ? sessionId : null,
          usage: s.usage,
          quota: s.quota,
        });
        set((x) => ({ items: [...x.items, { kind: "user", text: text.trim() }, { kind: "status", rows }] }));
        persistSoon();
        return;
      }
      if (get().status === "working" || get().status === "starting") {
        const q: Queued = { id: ++queueSeq, text, images };
        set((s) => ({ queued: [...s.queued, q] }));
        if (get().status === "working") await steer(q);
        return;
      }
      // Writing from a saved conversation continues it when the agent can
      // reload its session; otherwise it starts a new one.
      const viewing = get().viewing ? get().history.find((h) => h.id === get().viewing) : undefined;
      if (viewing) {
        set({ viewing: null });
        if (await resumeSession(viewing)) {
          conversationId = viewing.id;
          conversationStarted = viewing.startedAt;
          resumed = true;
          set({ status: "idle" });
        } else {
          startFresh();
          // Only worth saying when there was a session to reopen.
          set({ status: "idle", changes: [], items: viewing.sessionId ? [{ kind: "notice", tone: "info", text: `${agentDef(get().engine as AgentId).name} couldn't reopen that chat, so this is a new one.` }] : [] });
        }
      }
      const checkpoint = startTurn();
      // Sent instead of an earlier message: it can be edited again from the same place.
      const cursor = inheritedCursor;
      inheritedCursor = undefined;
      set((s) => ({ items: [...s.items, { kind: "user", text, checkpoint, ...(cursor ? { cursor } : {}) }], error: null, suggestion: "" }));
      if (!(await ensureSession()) || !client || !sessionId) return;
      set({ status: "working" });
      const begun = Date.now();
      try {
        step.reset();
        prompting = true;
        const turn = client.prompt(sessionId, promptParts(client, inCopy(text), images)).finally(() => {
          prompting = false;
        });
        // Written while the agent was starting: it can have them now.
        for (const q of get().queued) void steer(q);
        const stop = await turn;
        // How long it took, for the line under a long turn.
        const took = Date.now() - begun;
        set((s) => {
          const at = s.items.map((x) => x.kind).lastIndexOf("user");
          return at < 0 ? {} : { items: s.items.map((x, k) => (k === at && x.kind === "user" ? { ...x, took } : x)) };
        });
        // Stopping takes back what it hadn't read; otherwise the turn ends only once it has.
        if (stop !== "cancelled") {
          const unsent = get().queued.filter((q) => q.steering !== "given");
          if (unsent.length < get().queued.length) {
            set((s) => ({ queued: s.queued.filter((q) => q.steering === "given") }));
            showRead();
            set((s) => ({ queued: [...unsent, ...s.queued] }));
          }
        }
        persistSoon();
        set((s) => ({ status: "idle", items: stop === "refusal" ? [...s.items, { kind: "notice", tone: "error", text: "The agent declined to continue." }] : stop === "max_tokens" || stop === "max_turn_requests" ? [...s.items, { kind: "notice", tone: "info", text: "The agent stopped at its limit. Ask it to continue." }] : s.items }));
      } catch (e) {
        if (isAuthError(e)) set({ status: "signin", authMethods: client?.info?.authMethods ?? [] });
        else set({ status: "error", error: e instanceof Error ? e.message : String(e) });
      }
      set((s) => ({ queued: s.queued.map((q) => ({ ...q, steering: undefined })) }));
      persist();
      // The next queued message goes once this turn is over (not after an error).
      const next = get().status === "idle" ? get().queued[0] : undefined;
      if (next) {
        set((s) => ({ queued: s.queued.filter((q) => q.id !== next.id) }));
        setTimeout(() => void actions.send(next.text, next.images), 0);
      } else remoteAfterTurn();
    };

    Object.assign(chat, actions, {
      warmUp,
      id: () => conversationId,
      title: () => agentTitle ?? titleFor(get().items),
      busy,
      persist,
      stop: async () => {
        clearInterval(backgroundPoll);
        backgroundPoll = undefined;
        await stopClient();
      },
      settled: (path: string, now: string) => {
        const c = get().changes.find((x) => pathKey(x.path) === pathKey(path));
        if (c) actions.settleChange(c.path, now);
      },
    });
    return chat;
  }

  front = makeChat();
  // Kept or undone in the editor: each chat's list shows what the file holds now.
  onAiEditSettled((path, now) => {
    for (const c of [front, ...others]) c.settled(path, now);
  });

  /** The chat on screen, for the store's actions. */
  const on = (): Chat => front;

  return {
    ...freshSlice(savedEngine()),
    quota: [],
    account: null,
    others: [],
    shownChats: 0,
    setConfigOption: (id, value) => on().setConfigOption(id, value),
    send: (text, images) => on().send(text, images),
    resendFrom: (index, text, restoreFiles) => on().resendFrom(index, text, restoreFiles),
    cancel: () => on().cancel(),
    answer: (id, outcome) => on().answer(id, outcome),
    answerQuestion: (id, response) => on().answerQuestion(id, response),
    signIn: (methodId) => on().signIn(methodId),
    setMode: (modeId) => on().setMode(modeId),
    cycleMode: () => on().cycleMode(),
    unqueue: (id) => on().unqueue(id),
    sendQueuedNow: (id) => on().sendQueuedNow(id),
    clearBackground: () => on().clearBackground(),
    reset: () => on().reset(),
    warmUp: () => on().warmUp(),
    undoChange: (path) => on().undoChange(path),
    undoAllChanges: () => on().undoAllChanges(),
    settleChange: (path, content) => on().settleChange(path, content),
    keepChanges: () => on().keepChanges(),
    ownCopy: (yes) => on().ownCopy(yes),
    copyMoved: (base) => on().copyMoved(base),
    askOnTheSide: (question) => on().askOnTheSide(question),
    remoteControl: (yes, name) => on().remoteControl(yes, name),
    shownId: () => storeGet().viewing ?? front.id(),
    toTerminal: async () => {
      const { engine, viewing } = storeGet();
      if (engine === "gear") return;
      const def = agentDef(engine);
      const { toast } = await import("sonner");
      if (!def.resume) return void toast.info(`${def.name} chats can't be carried on in a terminal yet.`);
      if (front.busy()) return void toast.info(`Wait until ${def.name} is done, or stop it first.`, { description: "Only one of them can carry on the chat at a time." });
      front.persist();
      const id = viewing ?? front.id();
      const saved = storeGet().history.find((h) => h.id === id);
      if (!saved?.sessionId) return void toast.info("Send a message first: there's no session to carry on yet.");
      // Gear lets go of the session (the chat stays on screen to read), and the terminal takes it.
      leaveFront(null, saved.agent, { items: saved.items, viewing: saved.id, changes: saved.changes ?? [], copy: saved.copy ?? null });
      const history = storeGet().history.map((h) => (h.id === saved.id ? { ...h, inTerminal: true } : h));
      saveHistory(history);
      storeSet({ history });
      app().openTerminal({ cwd: saved.cwd, command: def.resume(saved.sessionId) });
    },
    noteQuit: () => {
      for (const c of [front, ...others]) c.noteQuit();
    },
    setEngine: (engine) => {
      rememberEngine(engine);
      if (engine === storeGet().engine) return;
      // A chat the agent works in carries on by itself.
      leaveFront(null, engine);
    },
    history: [],
    newChat: async () => {
      leaveFront(null, storeGet().engine);
    },
    openSaved: async (id) => {
      const saved = storeGet().history.find((c) => c.id === id);
      // Already in front: the live chat, or the one being looked at.
      if (!saved || id === storeGet().viewing || (id === front.id() && !storeGet().viewing)) return;
      const away = [...others].find((c) => c.id() === id);
      if (away) leaveFront(away, away.slice.engine);
      else leaveFront(null, storeGet().engine, { items: saved.items, viewing: id, changes: saved.changes ?? [], copy: saved.copy ?? null });
    },
    startAside: async (text, images = []) => {
      const engine = storeGet().engine;
      if (engine === "gear") return null;
      const chat = makeChat();
      chat.slice = freshSlice(engine, sliceOf(storeGet()));
      await chat.ownCopy(true);
      if (!chat.slice.copy) return null;
      others.add(chat);
      void chat.send(text, images);
      // In the chat list at once.
      chat.persist();
      noteOthers();
      return chat.id();
    },
    stopOther: (id) => {
      const c = [...others].find((x) => x.id() === id);
      if (!c) return;
      others.delete(c);
      noteOthers();
      // Nothing waiting goes after it, and its turn ends before the agent is let go.
      for (const q of c.slice.queued) c.unqueue(q.id);
      c.cancel();
      setTimeout(() => {
        c.persist();
        void c.stop();
      }, 1000);
    },
    updateSaved: (id, patch) => {
      const history = storeGet().history.map((c) => (c.id === id ? { ...c, ...patch } : c));
      saveHistory(history);
      storeSet({ history });
    },
    adopt: (saved) => {
      const history = upsert(storeGet().history, saved);
      saveHistory(history);
      storeSet({ history });
    },
    deleteSaved: (id, copyIsGone) => {
      const saved = storeGet().history.find((c) => c.id === id);
      // Its copy goes with it, once the user agrees to lose what wasn't brought over.
      if (saved?.copy && !copyIsGone) {
        const copy = saved.copy;
        void import("../lib/worktreeAgent").then(async (wt) => {
          if (!(await wt.discardCopy({ title: saved.title, copy }, async () => {
            // The agent lets go of the folder first.
            const away = [...others].find((c) => c.id() === id);
            if (away) {
              others.delete(away);
              away.cancel();
              await away.stop();
              noteOthers();
            }
            if (front.id() === id) await front.reset();
          })))
            return;
          storeGet().deleteSaved(id, true);
        });
        return;
      }
      const away = [...others].find((c) => c.id() === id);
      if (away) {
        others.delete(away);
        away.cancel();
        void away.stop();
        noteOthers();
      }
      const history = storeGet().history.filter((c) => c.id !== id);
      saveHistory(history);
      storeSet({ history, ...(storeGet().viewing === id ? { viewing: null, items: [] } : {}) });
    },
  };
});

// Load the saved conversations, keeping any started before the load finished,
// and reopen the one the user was in last so a relaunch picks up where they left off.
void loadHistory().then(async (saved) => {
  const s = useAcpStore.getState();
  const history = mergeHistory(saved, s.history);
  useAcpStore.setState({ history });
  saveHistory(history);
  const last = history[0];
  if (last && s.engine !== "gear" && s.items.length === 0 && !s.viewing && last.agent === s.engine) await s.openSaved(last.id);
});

// The Settings window can change the engine too; both windows share storage.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== ENGINE_KEY) return;
    const next = savedEngine();
    if (useAcpStore.getState().engine !== next) useAcpStore.getState().setEngine(next);
  });
}


/** Put before a question asked on the side, in the forked session. */
const SIDE_NOTE =
  "<note>The user asks a quick question on the side, about the work in this conversation, which may still be going on elsewhere. Answer it briefly and directly. Don't carry on with the task, and don't change any file or run anything that changes something: this is only a question.</note>";

/**
 * One question to the selected agent, for small helpers (commit messages,
 * explanations). Runs in its own short-lived session, refuses every tool
 * use, and returns the reply text.
 */
export async function acpOneShot(agent: AgentId, system: string, prompt: string): Promise<string> {
  let items: Item[] = [];
  let sid: string | null = null;
  const c = new AcpClient(agentDef(agent), {
    onUpdate: (s, u) => {
      if (s === sid) items = applyUpdate(items, u);
    },
    onPermission: async (req) => autoAnswer(req.options, false),
    onElicitation: async () => ({ action: "decline" }),
    readTextFile: async () => {
      throw new Error("Not available in a quick question");
    },
    writeTextFile: async () => {
      throw new Error("Not available in a quick question");
    },
  });
  try {
    await c.start(cwdNow());
    sid = (await c.newSession(cwdNow() ?? ".")).sessionId;
    await c.prompt(sid, [{ type: "text", text: `${system}\n\n${prompt}\n\nAnswer directly, without using tools.` }]);
    return lastAgentText(items);
  } catch (e) {
    if (isAuthError(e)) throw new Error(`Sign in to ${agentDef(agent).name} first: run \`${agentDef(agent).signIn}\` in a terminal.`);
    throw e;
  } finally {
    await c.stop();
  }
}
