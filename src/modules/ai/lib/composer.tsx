import { invoke } from "@tauri-apps/api/core";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { appendSpeech } from "@/modules/voice/engines";
import { type Conversation, inConversation, type ReplyView, SPOKEN_NOTE, takeCutIn, useConversationLoop } from "@/modules/voice/conversation";
import { useVoice, type Voice } from "@/modules/voice/useVoice";
import { expandSnippetTokens, type Snippet } from "../lib/snippets";
import { tryRunSlashCommand, type SlashCommandMeta } from "./slashCommands";
import { parallelTask, sideQuestion } from "../acp/commandMatch";
import { getOrCreateChat, useChatStore } from "../store/chatStore";
import { useSnippetsStore } from "../store/snippetsStore";
import { useAcpStore } from "../acp/store";
import { useAskStore } from "../store/askStore";
import { enqueue } from "../store/queueStore";
import type { UIMessage } from "ai";
import { noteStopped } from "./autoCheck";
import { getModel } from "../config";
import { type FileAttachment, readAttachment, readsPdf } from "./attachments";
import { rememberPrompt } from "./promptHistory";
import { toast } from "sonner";
import { openUsage } from "../components/UsageDialog";
import { overLimit, usd } from "./usage";
import { startTurn } from "./checkpoints";
import { AI_ATTACH_EVENT, type AiAttachDetail } from "./sendToAi";
import { ambientNote } from "./ambientContext";
import { getActiveEditor } from "@/modules/editor/lib/activeEditor";
import { app } from "@/app/appBridge";
import { currentWorkspaceEnv } from "@/modules/workspace";

type MessagePart =
  | { type: "text"; text: string }
  | { type: "file"; mediaType: string; url: string; filename?: string };

export const ACCEPTED_FILES =
  "image/*,.pdf,.txt,.md,.json,.yaml,.yml,.toml,.sh,.zsh,.bash,.py,.js,.jsx,.ts,.tsx,.rs,.go,.java,.c,.cpp,.h,.hpp,.html,.css,.csv,.log,.env,.config,.conf,.ini,Dockerfile,.dockerfile";


type ComposerCtx = {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  setValue: React.Dispatch<React.SetStateAction<string>>;
  files: FileAttachment[];
  addFiles: (list: Iterable<File> | null) => Promise<void>;
  /** Attach a file by absolute path — used by the file explorer's "Attach to Agent". */
  attachFileByPath: (path: string) => Promise<void>;
  removeFile: (id: string) => void;
  /** Attach a piece of text (terminal output, a diff…) as a chip; replaces one with the same name. */
  attachText: (name: string, text: string) => void;
  pickedSnippets: Snippet[];
  addSnippet: (s: Snippet) => void;
  removeSnippet: (id: string) => void;
  pickedCommands: SlashCommandMeta[];
  addCommand: (c: SlashCommandMeta) => void;
  removeCommand: (name: string) => void;
  isBusy: boolean;
  submit: () => void;
  stop: () => void;
  voice: Voice;
  conversation: Conversation;
  canSend: boolean;
  /** The open file sent along as context, or null (none open, or dismissed for it). */
  ambient: string | null;
  dismissAmbient: () => void;
};

const Ctx = createContext<ComposerCtx | null>(null);

const DRAFT_KEY = "gear.ai.draft";

/** "/parallel <task>": a new chat of the agent's takes it on in its own copy, and the user stays where they are. */
async function startAside(text: string, images: { mimeType: string; data: string }[]) {
  const acp = useAcpStore.getState();
  const id = await acp.startAside(text, images);
  if (!id) return;
  const { agentDef } = await import("../acp/agents");
  toast.success(`${agentDef(acp.engine as Exclude<typeof acp.engine, "gear">).name} is on it in a new chat`, {
    description: "In its own copy of the project. The chat list shows how it's going.",
    action: { label: "Open", onClick: () => void useAcpStore.getState().openSaved(id) },
  });
}

/** The chat in front of the user, as the voice conversation follows it. */
function replyView(): ReplyView {
  const acp = useAcpStore.getState();
  if (acp.engine !== "gear") {
    const from = acp.items.map((i) => i.kind).lastIndexOf("user") + 1;
    return {
      chat: `${acp.engine}:${acp.viewing ?? ""}`,
      turn: String(acp.items.filter((i) => i.kind === "user").length),
      text: acp.items
        .slice(from)
        .flatMap((i) => (i.kind === "agent" ? [i.text] : []))
        .join("\n\n"),
      busy: acp.status === "working" || acp.status === "starting",
      waiting: acp.permissions.length ? "approval" : null,
      failed: acp.status === "error" || acp.status === "signin",
    };
  }
  const { activeSessionId, agentMeta } = useChatStore.getState();
  const messages = activeSessionId ? getOrCreateChat(activeSessionId, true).messages : [];
  const from = messages.map((m) => m.role).lastIndexOf("user") + 1;
  return {
    chat: activeSessionId ?? "",
    turn: String(messages.filter((m) => m.role === "user").length),
    text: messages
      .slice(from)
      .flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])))
      .join("\n\n"),
    busy: agentMeta.status === "thinking" || agentMeta.status === "streaming",
    waiting: agentMeta.status !== "awaiting-approval" ? null : useAskStore.getState().pending.length ? "question" : "approval",
    failed: agentMeta.status === "error",
  };
}

export function useComposer(): ComposerCtx {
  const ctx = useContext(Ctx);
  if (!ctx)
    throw new Error("useComposer must be used inside <AiComposerProvider>");
  return ctx;
}

type ProviderProps = {
  children: React.ReactNode;
};

export function AiComposerProvider({ children }: ProviderProps) {
  const sessionId = useChatStore((s) => s.activeSessionId);
  const status = useChatStore((s) => s.agentMeta.status);
  // With Claude Code, Codex or Gemini CLI as the engine, the composer talks to that agent instead.
  const engine = useAcpStore((s) => s.engine);
  const acpStatus = useAcpStore((s) => s.status);
  const isBusy = engine === "gear" ? status === "thinking" || status === "streaming" : acpStatus === "working" || acpStatus === "starting";

  // An unsent message survives a restart, like the rest of the chat.
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(DRAFT_KEY) ?? "";
    } catch {
      return "";
    }
  });
  useEffect(() => {
    try {
      if (value) localStorage.setItem(DRAFT_KEY, value);
      else localStorage.removeItem(DRAFT_KEY);
    } catch {
      /* the draft is a nicety */
    }
  }, [value]);
  const [files, setFiles] = useState<FileAttachment[]>([]);
  const [pickedSnippets, setPickedSnippets] = useState<Snippet[]>([]);
  const [pickedCommands, setPickedCommands] = useState<SlashCommandMeta[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // The file in front of the user goes along as context until they dismiss it for that file.
  const [activePath, setActivePath] = useState<string | null>(() => getActiveEditor()?.path ?? null);
  const [dismissedPath, setDismissedPath] = useState<string | null>(null);
  useEffect(() => {
    const onActive = (e: Event) => setActivePath((e as CustomEvent<{ path?: string }>).detail?.path ?? null);
    window.addEventListener("gear:active-editor", onActive);
    return () => window.removeEventListener("gear:active-editor", onActive);
  }, []);
  const ambient = activePath && activePath !== dismissedPath ? activePath : null;
  const dismissAmbient = () => setDismissedPath(activePath);

  const focusSignal = useChatStore((s) => s.focusSignal);
  const pendingPrefill = useChatStore((s) => s.pendingPrefill);
  const consumePrefill = useChatStore((s) => s.consumePrefill);
  const pendingSelections = useChatStore((s) => s.pendingSelections);
  const consumeSelections = useChatStore((s) => s.consumeSelections);

  useEffect(() => {
    if (focusSignal === 0) return;
    textareaRef.current?.focus();
    if (pendingPrefill != null) {
      const text = consumePrefill();
      if (text) setValue((v) => (v ? `${text}${v}` : text));
    }
  }, [focusSignal, pendingPrefill, consumePrefill]);

  // Re-focus the textarea whenever the agent finishes a response
  const prevIsBusyRef = useRef(false);
  useEffect(() => {
    if (prevIsBusyRef.current && !isBusy) {
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
    prevIsBusyRef.current = isBusy;
  }, [isBusy, textareaRef]);

  // Listen for explorer's "Attach to Agent" event.
  useEffect(() => {
    const onAttach = (e: Event) => {
      const path = (e as CustomEvent<string>).detail;
      if (typeof path === "string" && path.length > 0) {
        void attachFileByPath(path);
      }
    };
    window.addEventListener("Gear:ai-attach-file", onAttach);
    return () => window.removeEventListener("Gear:ai-attach-file", onAttach);
    // attachFileByPath is stable for our purposes (closes over setFiles only)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (pendingSelections.length === 0) return;
    const drained = consumeSelections();
    if (drained.length === 0) return;
    setFiles((prev) => {
      const existing = new Set(prev.map((f) => f.id));
      const next: FileAttachment[] = [];
      for (const sel of drained) {
        if (existing.has(sel.id)) continue;
        next.push({
          id: sel.id,
          name:
            sel.source === "editor"
              ? "Editor selection"
              : "Terminal selection",
          kind: "selection",
          mediaType: "text/plain",
          text: sel.text,
          size: sel.text.length,
          source: sel.source,
        });
      }
      return next.length ? [...prev, ...next] : prev;
    });
  }, [pendingSelections, consumeSelections]);

  const voice = useVoice({
    handsFree: inConversation,
    cutIn: takeCutIn,
    onResult: (transcript: string) => {
      conversation.onWords();
      setValue((v) => appendSpeech(v, transcript));
      requestAnimationFrame(() => textareaRef.current?.focus());
    },
  });

  const conversation: Conversation = useConversationLoop({
    voice,
    draft: value,
    clearDraft: () => setValue(""),
    submit: () => submitRef.current(),
    reply: replyView,
  });

  const addFiles = async (list: Iterable<File> | null) => {
    if (!list) return;
    const next: FileAttachment[] = [];
    for (const f of Array.from(list)) {
      const att = await readAttachment(f);
      if ("problem" in att) toast.error("Can't attach that", { description: att.problem });
      else next.push(att);
    }
    if (next.length) setFiles((prev) => [...prev, ...next]);
  };

  const removeFile = (id: string) =>
    setFiles((prev) => prev.filter((f) => f.id !== id));

  const attachText = (name: string, text: string) =>
    setFiles((prev) => [
      ...prev.filter((f) => f.id !== `text-${name}`),
      { id: `text-${name}`, name, kind: "text", mediaType: "text/plain", text, size: text.length },
    ]);

  const addSnippet = (s: Snippet) =>
    setPickedSnippets((prev) =>
      prev.some((p) => p.id === s.id) ? prev : [...prev, s],
    );
  const removeSnippet = (id: string) =>
    setPickedSnippets((prev) => prev.filter((s) => s.id !== id));

  const addCommand = (cmd: SlashCommandMeta) =>
    setPickedCommands((prev) =>
      prev.some((p) => p.name === cmd.name) ? prev : [...prev, cmd],
    );
  const removeCommand = (name: string) =>
    setPickedCommands((prev) => prev.filter((c) => c.name !== name));

  const attachFileByPath = async (path: string): Promise<void> => {
    try {
      type ReadResult =
        | { kind: "text"; content: string; size: number }
        | { kind: "binary"; size: number }
        | { kind: "toolarge"; size: number; limit: number };
      const result = await invoke<ReadResult>("fs_read_file", {
        path,
        workspace: currentWorkspaceEnv(),
      });
      const name = path.split(/[\\/]/).pop() || path;
      const id = `path-${path}`;
      const ext = name.split(".").pop()?.toLowerCase() ?? "";
      // Too big to paste in, or a PDF an agent can open itself: point to it.
      const pointTo = (what: string) => attachText(name, `${what}: ${path}\nRead it (or the parts you need) with your file tools.`);
      if (ext === "pdf") {
        if (engine !== "gear") return pointTo("PDF file");
        const { convertFileSrc } = await import("@tauri-apps/api/core");
        const blob = await (await fetch(convertFileSrc(path))).blob();
        return addFiles([new File([blob], name, { type: "application/pdf" })]);
      }
      if (result.kind === "toolarge") return pointTo("Large file");
      const imageMediaTypes: Record<string, string> = {
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        gif: "image/gif",
        webp: "image/webp",
        svg: "image/svg+xml",
        ico: "image/x-icon",
        bmp: "image/bmp",
        avif: "image/avif",
      };
      const imageMediaType = imageMediaTypes[ext];
      if (result.kind === "binary" && imageMediaType) {
        // Reload as data URL via a fetch on the Tauri asset protocol or
        // a dedicated base64 command if available. Fall back to blob URL
        // from a re-fetch using the convertFileSrc helper.
        try {
          const { convertFileSrc } = await import("@tauri-apps/api/core");
          const assetUrl = convertFileSrc(path);
          const resp = await fetch(assetUrl);
          const blob = await resp.blob();
          const dataUrl = await new Promise<string>((res, rej) => {
            const reader = new FileReader();
            reader.onload = () => res(reader.result as string);
            reader.onerror = () => rej(reader.error);
            reader.readAsDataURL(blob);
          });
          setFiles((prev) => {
            if (prev.some((f) => f.id === id)) return prev;
            return [
              ...prev,
              {
                id,
                name,
                kind: "image",
                mediaType: imageMediaType,
                url: dataUrl,
                size: blob.size,
              } satisfies FileAttachment,
            ];
          });
          useChatStore.getState().focusInput();
        } catch {
          // convertFileSrc failed (e.g. path not allowlisted); skip silently.
        }
        return;
      }
      if (result.kind !== "text") return;
      setFiles((prev) => {
        if (prev.some((f) => f.id === id)) return prev;
        return [
          ...prev,
          {
            id,
            name,
            kind: "text",
            mediaType: "text/plain",
            text: result.content,
            size: result.size,
          } satisfies FileAttachment,
        ];
      });
      useChatStore.getState().focusInput();
    } catch (e) {
      console.error("attachFileByPath failed:", e);
    }
  };

  const submit = (fetched?: { prompt: string; commandName?: string }) => {
    let elsewhere: ((parts: UIMessage["parts"]) => void) | undefined;
    const trimmed = value.trim();
    if (
      !trimmed &&
      files.length === 0 &&
      pickedSnippets.length === 0 &&
      pickedCommands.length === 0
    )
      return;

    if (files.some((f) => f.kind === "pdf")) {
      const model = getModel(useChatStore.getState().selectedModelId);
      if (engine !== "gear") return void toast.error("This agent opens PDFs from disk", { description: "Remove it and attach the file with @, or write its path." });
      if (!readsPdf(model.provider)) return void toast.error(`${model.label} can't read PDFs`, { description: "Claude, OpenAI and Gemini models can. Switch the model or remove the PDF." });
    }
    if (!fetched) rememberPrompt(value);

    // Slash-command interception. `/plan` toggles plan mode; `/init` rewrites
    // the prompt to the AGENTS.md scan template before sending.
    let effectiveText = trimmed;
    let commandMarker: string | null = null;
    let commandSource = trimmed;
    if (pickedCommands.length > 0 && !trimmed.startsWith("/") && !trimmed.startsWith("#")) {
      commandSource = `#${pickedCommands[0].name} ${trimmed}`.trim();
    }
    // "/parallel <task>": the task goes to a new chat of the agent's, in its own copy.
    const aside = engine !== "gear" && !fetched ? parallelTask(commandSource, useAcpStore.getState().commands) : null;
    if (aside === "") return void toast.info("Usage: /parallel <task>", { description: "It starts in a new chat with its own copy of the project, and you stay in this one." });
    if (aside !== null) effectiveText = aside;
    // "/remote-control [name|off]": Gear shows the link as a code to scan, and when it's on.
    const remote = engine === "claude" && !fetched ? /^\/remote-control(?:\s+([\s\S]*))?$/i.exec(commandSource.trim()) : null;
    if (remote) {
      setValue("");
      setPickedCommands([]);
      const arg = remote[1]?.trim() ?? "";
      void useAcpStore.getState().remoteControl(arg.toLowerCase() !== "off", arg && arg.toLowerCase() !== "off" ? arg : undefined);
      return;
    }
    // "/btw <question>": answered beside the chat, from a copy of its conversation.
    const side = engine !== "gear" && !fetched && aside === null ? sideQuestion(commandSource, useAcpStore.getState().commands) : null;
    if (side === "") return void toast.info("Usage: /btw <question>", { description: "It's answered beside the chat and isn't added to it." });
    if (side !== null) {
      setValue("");
      setPickedCommands([]);
      void useAcpStore.getState().askOnTheSide(side);
      return;
    }
    // Agents (Claude Code, Codex, Gemini) have their own slash commands; pass those through.
    if (fetched) {
      effectiveText = fetched.prompt;
      if (fetched.commandName) commandMarker = `<Gear-command name="${fetched.commandName}" />`;
    } else if (engine === "gear" && (commandSource.startsWith("/") || commandSource.startsWith("#"))) {
      const outcome = tryRunSlashCommand(commandSource);
      if (outcome.kind === "handled") {
        setValue("");
        setPickedCommands([]);
        if (outcome.toast) toast.info(outcome.toast);
        return;
      }
      if (outcome.kind === "later") {
        const t = toast.loading(outcome.label);
        void outcome
          .get()
          .then((r) => {
            toast.dismiss(t);
            if (r) submit(r);
          })
          .catch((e) => toast.error(`Couldn't run ${trimmed.split(/\s/)[0]}`, { id: t, description: e instanceof Error ? e.message : String(e) }));
        return;
      }
      if (outcome.kind === "send-prompt") {
        effectiveText = outcome.prompt;
        elsewhere = outcome.deliver;
        if (outcome.commandName) {
          commandMarker = `<Gear-command name="${outcome.commandName}" />`;
        }
      }
    }

    const parts: MessagePart[] = [];
    const fileBlocks = files
      .filter((f) => f.kind === "text")
      .map(
        (f) =>
          `<file name="${f.name.replace(/"/g, "'")}" mediaType="${f.mediaType}">\n${f.text ?? ""}\n</file>`,
      );
    const selectionBlocks = files
      .filter((f) => f.kind === "selection")
      .map(
        (f) =>
          `<selection source="${f.source ?? "terminal"}">\n${f.text ?? ""}\n</selection>`,
      );
    const { body: bodyAfterTokens, blocks: snippetBlocks } = expandSnippetTokens(
      effectiveText,
      useSnippetsStore.getState().snippets,
    );
    const seenHandles = new Set<string>();
    const allSnippetBlocks: string[] = [];
    for (const s of pickedSnippets) {
      if (seenHandles.has(s.handle)) continue;
      seenHandles.add(s.handle);
      allSnippetBlocks.push(
        `<snippet name="${s.handle}">\n${s.content}\n</snippet>`,
      );
    }
    for (const block of snippetBlocks) {
      const m = block.match(/^<snippet name="([^"]+)"/);
      if (m && seenHandles.has(m[1])) continue;
      if (m) seenHandles.add(m[1]);
      allSnippetBlocks.push(block);
    }
    const ed = getActiveEditor();
    const range = ed && ed.path === ambient ? ed.view.state.selection.main : null;
    const note = ambient
      ? ambientNote(
          {
            path: ambient,
            selection:
              range && !range.empty && ed
                ? {
                    startLine: ed.view.state.doc.lineAt(range.from).number,
                    endLine: ed.view.state.doc.lineAt(range.to).number,
                    text: ed.view.state.sliceDoc(range.from, range.to),
                  }
                : null,
          },
          app().workspaceRoot(),
        )
      : "";
    const composed = [
      note,
      inConversation() ? SPOKEN_NOTE : "",
      commandMarker ?? "",
      allSnippetBlocks.join("\n\n"),
      selectionBlocks.join("\n\n"),
      fileBlocks.join("\n\n"),
      bodyAfterTokens,
    ]
      .filter(Boolean)
      .join("\n\n");
    if (composed) parts.push({ type: "text", text: composed });

    for (const f of files) {
      if ((f.kind === "image" || f.kind === "pdf") && f.url) {
        parts.push({
          type: "file",
          mediaType: f.mediaType,
          url: f.url,
          filename: f.name,
        });
      }
    }

    if (engine !== "gear") {
      const images = files
        .filter((f) => f.kind === "image" && f.url?.startsWith("data:"))
        .map((f) => ({ mimeType: f.mediaType, data: (f.url as string).replace(/^data:[^,]*,/, "") }));
      if (aside !== null) void startAside(composed, images);
      else void useAcpStore.getState().send(composed, images);
      const store = useChatStore.getState();
      if (!store.mini.open) store.openMini();
      setValue("");
      setFiles([]);
      setPickedSnippets([]);
      setPickedCommands([]);
      requestAnimationFrame(() => textareaRef.current?.focus());
      return;
    }

    if (!sessionId) return;
    const over = overLimit();
    if (over) {
      toast.error(`Monthly limit reached: ${usd(over.spent)} of ${usd(over.limit)}`, { description: "Raise or remove it to go on with Gear AI this month.", action: { label: "Change limit", onClick: openUsage } });
      return;
    }
    const clear = () => {
      setValue("");
      setFiles([]);
      setPickedSnippets([]);
      setPickedCommands([]);
      requestAnimationFrame(() => textareaRef.current?.focus());
    };
    if (elsewhere) {
      elsewhere(parts as UIMessage["parts"]);
      return clear();
    }
    // Mid-run (or while a tool waits for approval) it goes in after the current step.
    if (isBusy || status === "awaiting-approval") {
      enqueue(sessionId, parts as UIMessage["parts"]);
      return clear();
    }
    const chat = getOrCreateChat(sessionId);
    // Gear's own agent: this message starts a checkpoint turn too.
    const checkpoint = startTurn();
    void chat.sendMessage({ role: "user", parts, metadata: { checkpoint } } as Parameters<
      typeof chat.sendMessage
    >[0]);
    const store = useChatStore.getState();
    store.patchAgentMeta({ hitStepCap: false, compactionNotice: null });
    if (!store.mini.open) store.openMini();
    clear();
  };

  // Other parts of the app hand things to the agent (a failed run, a terminal error).
  const [sendQueued, setSendQueued] = useState(0);
  useEffect(() => {
    const onAttach = (e: Event) => {
      const d = (e as CustomEvent<AiAttachDetail>).detail;
      attachText(d.name, d.text);
      if (d.prompt !== undefined) setValue(d.prompt);
      if (d.send) setSendQueued((n) => n + 1);
      else requestAnimationFrame(() => textareaRef.current?.focus());
    };
    window.addEventListener(AI_ATTACH_EVENT, onAttach);
    return () => window.removeEventListener(AI_ATTACH_EVENT, onAttach);
  }, []);
  // Sent once the attachment and text above are in state.
  useEffect(() => {
    if (sendQueued) submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendQueued]);

  const stop = () => {
    noteStopped();
    if (engine !== "gear") return useAcpStore.getState().cancel();
    if (!sessionId) return;
    void getOrCreateChat(sessionId).stop();
  };

  const canSend =
    (value.trim().length > 0 ||
      files.length > 0 ||
      pickedSnippets.length > 0 ||
      pickedCommands.length > 0);

  const send = () => {
    // Sending ends dictation, so later words don't land in the emptied box.
    voice.cancel();
    submit();
    conversation.onSent();
  };
  const submitRef = useRef(send);
  submitRef.current = send;

  const ctx: ComposerCtx = {
    textareaRef,
    value,
    setValue,
    files,
    addFiles,
    attachFileByPath,
    removeFile,
    attachText,
    pickedSnippets,
    addSnippet,
    removeSnippet,
    pickedCommands,
    addCommand,
    removeCommand,
    isBusy,
    submit: send,
    stop,
    voice,
    conversation,
    canSend,
    ambient,
    dismissAmbient,
  };

  return <Ctx.Provider value={ctx}>{children}</Ctx.Provider>;
}
