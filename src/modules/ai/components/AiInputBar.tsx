import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  ArrowUp02Icon,
  Cancel01Icon,
  CodeIcon,
  File01Icon,
  HashtagIcon,
  Key01Icon,
  StopIcon,
  TerminalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getModel, useModels } from "@/modules/ai/config";
import type { FileAttachment } from "../lib/attachments";
import { dropSuggestion, useSuggestion } from "../lib/chatExtras";
import { useComposer } from "../lib/composer";
import { useWorkspaceFiles } from "../hooks/useWorkspaceFiles";
import { SLASH_COMMANDS } from "../lib/slashCommands";
import type { Snippet } from "../lib/snippets";
import { useChatStore } from "../store/chatStore";
import { useSnippetsStore } from "../store/snippetsStore";
import { AGENTS, type AgentDef, detectAgents } from "../acp/agents";
import { useAcpStore } from "../acp/store";
import { EngineSwitcher, engineLabel } from "../acp/EngineSwitcher";
import { AgentSwitcher } from "./AgentSwitcher";
import { loadLibrary, useLibrary } from "../custom/library";
import { AttachMenu } from "./AttachMenu";
import { cycleGearMode, GearModePicker } from "./GearModePicker";
import { useConversation } from "@/modules/voice/conversation";
import { ConversationBar, ConversationButton } from "@/modules/voice/ConversationBar";
import { VoiceButton, VoiceStatus } from "@/modules/voice/VoiceButton";
import { ModePicker } from "../acp/ModePicker";
import { AgentSettings } from "../acp/AgentSettings";
import { UsageMeter } from "../acp/UsageMeter";
import { EffortDropdown, ModelDropdown } from "./AiStatusBarControls";
import { GEAR_BTW, GEAR_PARALLEL, GEAR_STATUS, matchCommands, sendsAsTyped } from "../acp/commandMatch";
import { FilePickerContent, type PickerEntry } from "./FilePicker";
import { findMentions } from "../lib/findMentions";
import { matchMentions, type Mention, resourceMention } from "../lib/mentions";
import { ensureMcp, useMcpStore } from "../mcp/manager";
import { isLongPaste, pasteName } from "../lib/pasted";
import { isRecalling, recallPrompt } from "../lib/promptHistory";
import { toast } from "sonner";
import { SnippetPickerContent, type PickerItem } from "./SnippetPicker";

type SnippetTrigger = {
  start: number;
  end: number;
  query: string;
  char: "#" | "/";
};

type FileTrigger = {
  start: number;
  end: number;
  query: string;
};

function detectSnippetTrigger(
  value: string,
  caret: number,
): SnippetTrigger | null {
  for (let i = caret - 1; i >= 0; i--) {
    const ch = value[i];
    if (ch === "#" || ch === "/") {
      const prev = i === 0 ? " " : value[i - 1];
      if (!/\s/.test(prev)) return null;
      const slice = value.slice(i + 1, caret);
      if (!/^[a-z0-9-]*$/i.test(slice)) return null;
      return { start: i, end: caret, query: slice.toLowerCase(), char: ch };
    }
    if (/\s/.test(ch)) return null;
    if (!/[a-z0-9-]/i.test(ch)) return null;
  }
  return null;
}

function detectFileTrigger(
  value: string,
  caret: number,
): FileTrigger | null {
  for (let i = caret - 1; i >= 0; i--) {
    const ch = value[i];
    if (ch === "@") {
      const prev = i === 0 ? " " : value[i - 1];
      if (!/\s/.test(prev)) return null;
      const slice = value.slice(i + 1, caret);
      return { start: i, end: caret, query: slice };
    }
    if (/\s/.test(ch)) return null;
  }
  return null;
}

/**
 * The AI composer. While the docked AI panel is open it is the only live one:
 * every composer shares one draft, so a second one elsewhere (the bottom bar,
 * a terminal's AI mode) would open its own pickers and handle keys too.
 */
export function AiInputBar({ inPanel = false }: { inPanel?: boolean } = {}) {
  const docked = useChatStore((s) => s.mini.open);
  if (!inPanel && docked) {
    return (
      <button
        type="button"
        onClick={() => useChatStore.getState().focusInput(null)}
        className="w-full rounded-xl border border-dashed border-border/70 px-3 py-2 text-left text-[12px] text-muted-foreground hover:bg-muted/40 hover:text-foreground"
      >
        Ask in the AI panel →
      </button>
    );
  }
  return <ComposerBar inPanel={inPanel} />;
}

function ComposerBar({ inPanel }: { inPanel: boolean }) {
  const c = useComposer();
  const talking = useConversation((s) => s.on);
  const snippets = useSnippetsStore((s) => s.snippets);
  const workspaceRoot = useChatStore((s) => s.live.getWorkspaceRoot());
  const selectedModelId = useChatStore((s) => s.selectedModelId);

  const chatId = useChatStore((s) => s.activeSessionId);
  const suggestion = useSuggestion((s) => (s.on && s.chat === chatId ? s.text : ""));
  // Claude Code makes its own guess, after each of its replies.
  const agentSuggestion = useAcpStore((s) => (s.status === "idle" && !s.viewing ? s.suggestion : ""));
  const suggestionsOn = useSuggestion((s) => s.on);
  // Something else was sent: it no longer follows.
  useEffect(() => {
    if (c.isBusy) dropSuggestion();
  }, [c.isBusy]);

  const [trigger, setTrigger] = useState<SnippetTrigger | null>(null);
  const [fileTrigger, setFileTrigger] = useState<FileTrigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const shiftHeld = useRef(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const catalog = useModels();
  const supportsVision = useMemo(
    () => getModel(selectedModelId).tags?.includes("vision") ?? false,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedModelId, catalog],
  );
  const hasImageAttachment = c.files.some((f) => f.kind === "image");
  const engine = useAcpStore((s) => s.engine);
  const offered = c.isBusy ? "" : engine === "gear" ? suggestion : suggestionsOn ? agentSuggestion : "";
  const takesMidTurn = useAcpStore((s) => s.steers);
  const agentCommands = useAcpStore((s) => s.commands);
  const showVisionWarning = hasImageAttachment && !supportsVision && engine === "gear";
  const workspaceFiles = useWorkspaceFiles(workspaceRoot, fileTrigger !== null);

  const [fileQuery, setFileQuery] = useState("");
  useEffect(() => {
    if (!fileTrigger) {
      setFileQuery("");
      return;
    }
    const q = fileTrigger.query;
    const t = window.setTimeout(() => setFileQuery(q), 50);
    return () => window.clearTimeout(t);
  }, [fileTrigger]);

  useLayoutEffect(() => {
    autoresize(c.textareaRef.current);
  }, [c.value, c.textareaRef, inPanel]);
  // A narrower or wider panel wraps the text differently.
  useEffect(() => {
    const el = c.textareaRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const seen = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      autoresize(el);
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [c.textareaRef, inPanel]);

  const updateTrigger = () => {
    const el = c.textareaRef.current;
    if (!el) {
      setTrigger(null);
      setFileTrigger(null);
      return;
    }
    const caret = el.selectionStart ?? 0;
    setTrigger(detectSnippetTrigger(c.value, caret));
    setFileTrigger(detectFileTrigger(c.value, caret));
  };

  useEffect(updateTrigger, [c.value, c.textareaRef]);

  const custom = useLibrary((s) => s.commands);
  const serverPrompts = useMcpStore((s) => s.prompts);
  const serverResources = useMcpStore((s) => s.resources);
  const slashOpen = trigger?.char === "/" && engine === "gear";
  useEffect(() => {
    if (!slashOpen) return;
    void loadLibrary(workspaceRoot);
    void ensureMcp(workspaceRoot).catch(() => {});
  }, [slashOpen, workspaceRoot]);

  const filteredItems = useMemo<PickerItem[]>(() => {
    if (!trigger) return [];
    const q = trigger.query;
    // Gear's own commands act on Gear AI; an agent has its own.
    const cmdItems: PickerItem[] = (engine === "gear" ? Object.values(SLASH_COMMANDS) : [])
      .filter(
        (c) => !q || c.name.includes(q) || c.label.toLowerCase().includes(q),
      )
      .map((command) => ({ kind: "command", command }));
    // The agent's own commands come first: they're what "/" means in Claude Code.
    const agentItems: PickerItem[] =
      engine !== "gear" && trigger.char === "/"
        ? [
            ...matchCommands(agentCommands, q).map((a): PickerItem => ({ kind: "agent", name: a.name, description: a.description, hint: a.hint, agent: engineLabel(engine) })),
            // Answered by Gear: agents have no /status outside their terminal.
            ...(!agentCommands.some((a) => a.name === "status") && matchCommands([GEAR_STATUS], q).length ? [{ kind: "agent" as const, ...GEAR_STATUS, agent: "Gear" }] : []),
            ...(!agentCommands.some((a) => a.name === "parallel") && matchCommands([GEAR_PARALLEL], q).length ? [{ kind: "agent" as const, ...GEAR_PARALLEL, agent: "Gear" }] : []),
            ...(!agentCommands.some((a) => a.name === "btw") && matchCommands([GEAR_BTW], q).length ? [{ kind: "agent" as const, ...GEAR_BTW, agent: "Gear" }] : []),
          ]
        : [];
    // The user's own commands and skills; agents list theirs themselves.
    const own: PickerItem[] =
      engine === "gear"
        ? custom
            .filter((x) => x.forUser && (!q || x.name.includes(q) || x.description.toLowerCase().includes(q)))
            .sort((a, b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)))
            .map((x) => ({ kind: "agent", name: x.name, description: x.description, hint: x.hint, agent: "Your" }))
        : [];
    const fromServers: PickerItem[] =
      engine === "gear"
        ? serverPrompts
            .filter((p) => !custom.some((x) => x.name === p.command) && (!q || p.command.includes(q) || (p.description ?? "").toLowerCase().includes(q)))
            .map((p) => ({ kind: "agent", name: p.command, description: p.description ?? p.title ?? "", hint: p.arguments?.map((a) => (a.required ? `<${a.name}>` : `[${a.name}]`)).join(" "), agent: "Your" }))
        : [];
    if (trigger.char === "/") return [...agentItems, ...own, ...fromServers, ...cmdItems];
    const snipItems: PickerItem[] = snippets
      .filter(
        (s) =>
          !q ||
          s.handle.includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q),
      )
      .map((snippet) => ({ kind: "snippet", snippet }));
    return [...cmdItems, ...snipItems];
  }, [trigger, snippets, engine, agentCommands, custom, serverPrompts]);

  // The entry whose name was typed comes first, wherever its section is; a word in a description comes last.
  const bestItem = useMemo(() => {
    const q = trigger?.query;
    if (!q) return 0;
    const nameOf = (it: PickerItem) => (it.kind === "agent" ? it.name : it.kind === "command" ? it.command.name : it.snippet.handle);
    const rank = (it: PickerItem) => (nameOf(it) === q ? 0 : nameOf(it).startsWith(q) ? 1 : nameOf(it).includes(q) ? 2 : 3);
    return filteredItems.reduce((best, it, i) => (rank(it) < rank(filteredItems[best]) ? i : best), 0);
  }, [filteredItems, trigger?.query]);

  const FILE_PICKER_CAP = 30;
  const filteredFiles = useMemo<string[]>(() => {
    if (!fileTrigger) return [];
    const q = fileQuery.toLowerCase();
    if (!q) return workspaceFiles.files.slice(0, FILE_PICKER_CAP);
    const out: string[] = [];
    for (const f of workspaceFiles.files) {
      if (f.toLowerCase().includes(q)) {
        out.push(f);
        if (out.length >= FILE_PICKER_CAP) break;
      }
    }
    return out;
  }, [fileTrigger, fileQuery, workspaceFiles.files]);

  // Terminal, problems, changes… first, then files, then folders.
  const [lookedUp, setLookedUp] = useState<{ query: string; found: Mention[]; done?: boolean }>({ query: "", found: [] });
  const looking = fileTrigger !== null;
  useEffect(() => {
    if (!looking || !fileQuery) return;
    let late = false;
    const show = (done?: boolean) => (found: Mention[]) => {
      if (!late) setLookedUp({ query: fileQuery, found, done });
    };
    void findMentions(fileQuery, workspaceRoot, show()).then(show(true));
    return () => {
      late = true;
    };
  }, [looking, fileQuery, workspaceRoot]);

  const attachEntries = useMemo<PickerEntry[]>(() => {
    if (!fileTrigger) return [];
    const mentions = matchMentions(fileQuery, workspaceFiles.files).map((mention) => ({ kind: "mention" as const, mention }));
    const offered = serverResources
      .filter((r) => !fileQuery || `${r.name} ${r.title ?? ""} ${r.uri}`.toLowerCase().includes(fileQuery.toLowerCase()))
      .slice(0, 12)
      .map((r) => ({ kind: "mention" as const, mention: resourceMention(r) }));
    const more = (lookedUp.query === fileQuery ? lookedUp.found : []).map((mention) => ({ kind: "mention" as const, mention }));
    const docs = more.filter((m) => m.mention.icon === "docs");
    // A file by that very name is what was meant most often.
    return [...mentions.filter((m) => m.mention.icon !== "folder"), ...offered, ...docs, ...(filteredFiles.length > 6 ? more.filter((m) => m.mention.icon === "symbol") : []), ...filteredFiles.map((path) => ({ kind: "file" as const, path })), ...mentions.filter((m) => m.mention.icon === "folder"), ...more.filter((m) => m.mention.icon !== "docs" && !(filteredFiles.length > 6 && m.mention.icon === "symbol"))];
  }, [fileTrigger, fileQuery, workspaceFiles.files, filteredFiles, serverResources, lookedUp]);

  const fileTriggerOpen = fileTrigger !== null;
  const snippetTriggerOpen = trigger !== null;
  useEffect(() => {
    setActiveIndex(0);
  }, [snippetTriggerOpen, fileTriggerOpen, fileQuery]);
  useEffect(() => {
    if (snippetTriggerOpen) setActiveIndex(bestItem);
  }, [snippetTriggerOpen, bestItem, trigger?.query]);

  const pickerOpen = trigger !== null || fileTrigger !== null;

  const onPickItem = (item: PickerItem) => {
    if (!trigger) return;
    const before = c.value.slice(0, trigger.start);
    const afterRaw = c.value.slice(trigger.end);
    let insert = "";
    if (item.kind === "agent") {
      // Typed as text: the agent runs it when the message is sent.
      insert = `/${item.name} `;
    } else if (item.kind === "snippet") {
      const needsSpace = afterRaw.length === 0 || !/^\s/.test(afterRaw);
      insert = `#${item.snippet.handle}${needsSpace ? " " : ""}`;
      c.addSnippet(item.snippet);
    } else {
      c.addCommand(item.command);
    }
    const after =
      item.kind === "command" ? afterRaw.replace(/^\s+/, "") : afterRaw;
    c.setValue(`${before}${insert}${after}`);
    setTrigger(null);
    setActiveIndex(0);
    requestAnimationFrame(() => {
      const el = c.textareaRef.current;
      if (!el) return;
      const caret = before.length + insert.length;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  const onPickFile = async (filePath: string) => {
    if (!fileTrigger || !workspaceRoot) return;
    const before = c.value.slice(0, fileTrigger.start);
    const after = c.value.slice(fileTrigger.end);
    c.setValue(`${before}${after}`);
    setFileTrigger(null);
    setActiveIndex(0);
    const fullPath = workspaceRoot.endsWith("/")
      ? `${workspaceRoot}${filePath}`
      : `${workspaceRoot}/${filePath}`;
    await c.attachFileByPath(fullPath);
    requestAnimationFrame(() => {
      const el = c.textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(before.length, before.length);
    });
  };

  const onPickEntry = async (entry: PickerEntry) => {
    if (entry.kind === "file") return onPickFile(entry.path);
    if (!fileTrigger) return;
    const m = entry.mention;
    c.setValue(`${c.value.slice(0, fileTrigger.start)}${c.value.slice(fileTrigger.end)}`);
    setFileTrigger(null);
    setActiveIndex(0);
    const slow = m.icon === "web" ? toast.loading(`Reading ${m.label}…`) : undefined;
    try {
      const a = await m.get();
      if (a === "none") return;
      if (a) c.attachText(a.name, a.text);
      else toast.info(m.empty);
    } catch (e) {
      toast.error(`Couldn't attach ${m.label}`, { description: e instanceof Error ? e.message : String(e) });
    } finally {
      if (slow !== undefined) toast.dismiss(slow);
    }
    c.textareaRef.current?.focus();
  };

  const pickActive = () => {
    if (fileTrigger) {
      const entry = attachEntries[activeIndex];
      if (entry) void onPickEntry(entry);
      return;
    }
    const it = filteredItems[activeIndex];
    if (it) onPickItem(it);
  };

  return (
    <div
      className={cn(
        "shrink-0 border border-border/40 bg-background/60 backdrop-blur-xl transition-all",
        // Docked: flush in its panel; the free-standing bar floats with a shadow.
        inPanel ? "rounded-xl px-2.5 py-1.5 focus-within:border-primary/40" : "px-4 py-3 mx-4 my-3 rounded-2xl shadow-2xl",
        isDragOver && "bg-primary/10 border-primary/50",
      )}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        void c.addFiles(e.dataTransfer.files);
      }}
    >
      <div
        className={cn(
          "flex flex-col gap-1.5 rounded-lg px-1 py-1",
          "transition-colors focus-within:border-border",
        )}
      >
        {inPanel && c.ambient && (
          <div className="flex">
            <span
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
              title={`${c.ambient} (and any selection in it) goes along as context`}
              data-ai-ambient
            >
              <HugeiconsIcon icon={File01Icon} size={11} />
              <span className="truncate">{c.ambient.replace(/\\/g, "/").split("/").pop()}</span>
              <button type="button" aria-label="Don't send this file as context" onClick={c.dismissAmbient} className="ml-0.5 rounded hover:text-foreground">
                <HugeiconsIcon icon={Cancel01Icon} size={10} />
              </button>
            </span>
          </div>
        )}
        <ChipsRow
          files={c.files}
          onRemoveFile={c.removeFile}
          snippets={c.pickedSnippets}
          onRemoveSnippet={(id) => {
            const snip = c.pickedSnippets.find((s) => s.id === id);
            c.removeSnippet(id);
            if (!snip) return;
            const re = new RegExp(`(^|\\s)#${snip.handle}\\b ?`);
            c.setValue((v) => v.replace(re, (_m, lead: string) => lead));
          }}
          commands={c.pickedCommands}
          onRemoveCommand={(name) => c.removeCommand(name)}
        />

        <AnimatePresence initial={false}>
          {showVisionWarning && (
            <motion.div
              key="vision-warning"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.12 }}
              className="flex items-center gap-1 px-1 text-[11px] text-amber-500"
            >
              <span>⚠</span>
              <span>
                The selected model doesn&apos;t support images — switch to a
                vision-capable model.
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        <Popover open={pickerOpen}>
          <PopoverAnchor asChild>
            {/* In the panel the text gets the full width; its controls sit underneath. */}
            <div className={inPanel ? "flex flex-col gap-1.5" : "flex items-start gap-2"}>
              <textarea
                ref={c.textareaRef}
                value={c.value}
                onChange={(e) => c.setValue(e.target.value)}
                onKeyUp={updateTrigger}
                onClick={updateTrigger}
                onSelect={updateTrigger}
                onPaste={(e) => {
                  const { files } = e.clipboardData;
                  if (files.length > 0) {
                    const hasImages = Array.from(files).some((f) =>
                      f.type.startsWith("image/"),
                    );
                    if (hasImages) {
                      e.preventDefault();
                      void c.addFiles(files);
                      return;
                    }
                  }
                  // Shift held (paste as plain text) keeps it in the message.
                  const text = e.clipboardData.getData("text/plain");
                  if (text && isLongPaste(text) && !shiftHeld.current) {
                    e.preventDefault();
                    c.attachText(pasteName(text, c.files.map((f) => f.name)), text);
                  }
                }}
                onKeyDown={(e) => {
                  shiftHeld.current = e.shiftKey;
                  // Shift+Tab switches the agent's mode, as in Claude Code.
                  if (e.key === "Tab" && e.shiftKey && !pickerOpen && (engine === "gear" || useAcpStore.getState().modes.length > 1)) {
                    e.preventDefault();
                    if (engine === "gear") cycleGearMode();
                    else useAcpStore.getState().cycleMode();
                    return;
                  }
                  if (offered && !c.value && !pickerOpen && !e.shiftKey && (e.key === "Tab" || e.key === "ArrowRight")) {
                    e.preventDefault();
                    c.setValue(offered);
                    dropSuggestion();
                    useAcpStore.setState({ suggestion: "" });
                    return;
                  }
                  if (pickerOpen) {
                    const items = fileTrigger ? attachEntries : filteredItems;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setActiveIndex((i) =>
                        Math.min(i + 1, Math.max(0, items.length - 1)),
                      );
                      return;
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setActiveIndex((i) => Math.max(0, i - 1));
                      return;
                    }
                    if (e.key === "Tab" || e.key === "Enter") {
                      if (items.length > 0) {
                        e.preventDefault();
                        // Typed in full, a command runs right away, as it does everywhere else.
                        const it = trigger && filteredItems[activeIndex];
                        if (e.key === "Enter" && it && it.kind === "command" && c.value.trim().slice(1) === it.command.name) {
                          setTrigger(null);
                          c.submit();
                          return;
                        }
                        // An agent's command typed in full, or one no command's name starts
                        // with, goes as typed: Enter doesn't swap it for a description match.
                        if (e.key === "Enter" && trigger?.char === "/" && engine !== "gear" && sendsAsTyped(trigger.query, c.value, filteredItems)) {
                          setTrigger(null);
                          c.submit();
                          return;
                        }
                        pickActive();
                        return;
                      }
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      if (fileTrigger) {
                        const before = c.value.slice(0, fileTrigger.start);
                        const after = c.value.slice(fileTrigger.end);
                        c.setValue(`${before}${after}`);
                        setFileTrigger(null);
                      } else {
                        setTrigger(null);
                      }
                      return;
                    }
                  }
                  // Esc stops the reply, as in Claude Code.
                  if (e.key === "Escape" && c.isBusy && !e.defaultPrevented) {
                    e.preventDefault();
                    void c.stop();
                    return;
                  }
                  // Up in an empty box (or while browsing) brings back earlier messages.
                  if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && (isRecalling() || (e.key === "ArrowUp" && !c.value))) {
                    const el = e.currentTarget;
                    const edge = e.key === "ArrowUp" ? !el.value.slice(0, el.selectionStart).includes("\n") : !el.value.slice(el.selectionEnd).includes("\n");
                    const text = edge ? recallPrompt(e.key === "ArrowUp" ? -1 : 1, c.value) : null;
                    if (text !== null) {
                      e.preventDefault();
                      c.setValue(text);
                      requestAnimationFrame(() => el.setSelectionRange(text.length, text.length));
                      return;
                    }
                  }
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    c.submit();
                  }
                }}
                title={offered && !c.value ? "Tab to use the suggestion" : undefined}
                placeholder={
                  offered
                    ? `${offered}   (Tab)`
                    : inPanel
                    ? `Ask ${engine === "gear" ? "Gear" : engineLabel(engine)}…  (@ files, ${engine === "gear" ? "#" : "/"} commands)`
                    : engine === "gear"
                      ? "Ask Gear anything   -   # for snippets and commands, @ for files"
                      : `Ask ${engineLabel(engine)}   -   @ for files, / for its commands`
                }
                rows={1}
                className={cn(
                  // In the panel's column, flex-1 would size the box from its one row and ignore the height set for its text.
                  inPanel ? "w-full shrink-0" : "flex-1",
                  "max-h-[40vh] resize-none bg-transparent text-[13px] leading-relaxed outline-none",
                  "placeholder:text-muted-foreground/60",
                )}
              />
              {/* In the docked panel the header has the switcher already. */}
              {!inPanel && (engine === "gear" ? <AgentSwitcher /> : <EngineSwitcher />)}
              {inPanel && (
                <div className="flex min-w-0 items-center gap-1">
                  <AttachMenu />
                  <ModePicker />
                  <AgentSettings />
                  <UsageMeter />
                  {engine === "gear" && <GearModePicker />}
                  {engine === "gear" && <ModelDropdown />}
                  {engine === "gear" && <EffortDropdown />}
                  <div className="flex-1" />
                  {!talking && <VoiceButton voice={c.voice} />}
                  {!talking && <ConversationButton conversation={c.conversation} />}
                  {c.isBusy && (
                    <Button type="button" size="icon" variant="secondary" onClick={c.stop} className="size-7 shrink-0 rounded-lg" aria-label="Stop" title="Stop">
                      <HugeiconsIcon icon={StopIcon} size={13} />
                    </Button>
                  )}
                  {/* While the agent works, a written message can still go. */}
                  {(!c.isBusy || c.canSend) && (
                    <Button type="button" size="icon" onClick={c.submit} disabled={!c.canSend} className="size-7 shrink-0 rounded-lg" aria-label={c.isBusy && engine !== "gear" && !takesMidTurn ? "Queue" : "Send"} title={c.isBusy ? (engine === "gear" ? "Send: Gear reads it after its current step (Enter)" : takesMidTurn ? `Send: ${engineLabel(engine)} reads it at its next step (Enter)` : `Queue: sent when ${engineLabel(engine)} finishes (Enter)`) : "Send (Enter)"}>
                      <HugeiconsIcon icon={ArrowUp02Icon} size={14} strokeWidth={2} />
                    </Button>
                  )}
                </div>
              )}
            </div>
          </PopoverAnchor>
          {fileTrigger ? (
            <FilePickerContent
              entries={attachEntries}
              activeIndex={activeIndex}
              indexing={workspaceFiles.indexing}
              looking={!!fileQuery && !(lookedUp.query === fileQuery && lookedUp.done)}
              truncated={workspaceFiles.truncated}
              hasWorkspace={workspaceRoot !== null}
              onPick={(e) => void onPickEntry(e)}
              onHover={setActiveIndex}
            />
          ) : (
            <SnippetPickerContent
              items={filteredItems}
              activeIndex={activeIndex}
              onPick={onPickItem}
              onHover={setActiveIndex}
            />
          )}
        </Popover>

        {talking ? <ConversationBar conversation={c.conversation} voice={c.voice} /> : <VoiceStatus voice={c.voice} />}
      </div>
    </div>
  );
}

function ChipsRow({
  files,
  onRemoveFile,
  snippets,
  onRemoveSnippet,
  commands,
  onRemoveCommand,
}: {
  files: FileAttachment[];
  onRemoveFile: (id: string) => void;
  snippets: Snippet[];
  onRemoveSnippet: (id: string) => void;
  commands: { name: string; label: string; icon: typeof HashtagIcon }[];
  onRemoveCommand: (name: string) => void;
}) {
  if (files.length === 0 && snippets.length === 0 && commands.length === 0)
    return null;
  return (
    <div className="flex flex-wrap gap-1">
      <AnimatePresence initial={false}>
        {commands.map((cmd) => (
          <motion.div
            key={`cmd-${cmd.name}`}
            layout
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.92 }}
            transition={{ duration: 0.12 }}
            className="group flex items-center gap-1 rounded-md border border-border/60 bg-card px-1.5 py-0.5 text-[11px]"
            title={cmd.label}
          >
            <HugeiconsIcon
              icon={cmd.icon}
              size={11}
              strokeWidth={1.75}
              className="text-muted-foreground"
            />
            <span className="font-medium">#{cmd.name}</span>
            <button
              type="button"
              onClick={() => onRemoveCommand(cmd.name)}
              className="ml-0.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
              aria-label="Remove command"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={10} strokeWidth={2} />
            </button>
          </motion.div>
        ))}
        {snippets.map((s) => (
          <motion.div
            key={`snip-${s.id}`}
            layout
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.92 }}
            transition={{ duration: 0.12 }}
            className="group flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary"
            title={s.description || s.name}
          >
            <HugeiconsIcon
              icon={HashtagIcon}
              size={11}
              strokeWidth={2}
              className="opacity-80"
            />
            <span className="font-medium">{s.handle}</span>
            <button
              type="button"
              onClick={() => onRemoveSnippet(s.id)}
              className="ml-0.5 opacity-0 transition-opacity group-hover:opacity-100"
              aria-label="Remove snippet"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={10} strokeWidth={2} />
            </button>
          </motion.div>
        ))}
        {files.map((f) => (
          <motion.div
            key={f.id}
            layout
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.92 }}
            transition={{ duration: 0.12 }}
            className="group flex items-center gap-1 rounded-md border border-border/60 bg-card px-1.5 py-0.5 text-[11px]"
          >
            {f.kind === "image" && f.url ? (
              <img src={f.url} alt="" className="size-4 rounded object-cover" />
            ) : f.kind === "selection" ? (
              <HugeiconsIcon
                icon={f.source === "editor" ? CodeIcon : TerminalIcon}
                size={11}
                strokeWidth={1.75}
                className="text-muted-foreground"
              />
            ) : (
              <span className="font-mono text-[10px] text-muted-foreground">
                {extOf(f.name)}
              </span>
            )}
            <span className="max-w-35 truncate">
              {f.name}
              {f.kind === "selection" && f.text ? (
                <span className="ml-1 text-muted-foreground">
                  · {selLineCount(f.text)}L
                </span>
              ) : null}
            </span>
            <button
              type="button"
              onClick={() => onRemoveFile(f.id)}
              className="ml-0.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
              aria-label="Remove"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={10} strokeWidth={2} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function selLineCount(text: string): number {
  if (!text) return 0;
  const trimmed = text.replace(/\n+$/, "");
  if (!trimmed) return 0;
  return trimmed.split("\n").length;
}

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i === -1 ? "FILE" : name.slice(i + 1).toUpperCase();
}

function autoresize(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  // The class caps it at part of the window; past that it scrolls.
  el.style.height = `${el.scrollHeight}px`;
}

export type AiInputBarProps = { tabId: number };

export function AiInputBarConnect({ onAdd }: { onAdd: () => void }) {
  // Agents the user already has, which run on their subscription with no key.
  const [ready, setReady] = useState<AgentDef[]>([]);
  const setEngine = useAcpStore((s) => s.setEngine);
  useEffect(() => {
    void detectAgents().then((a) => setReady(AGENTS.filter((d) => a[d.id].installed && a[d.id].launcher)));
  }, []);
  return (
    <div className="shrink-0 border border-border/40 bg-background/60 backdrop-blur-xl px-4 py-3 mx-4 my-3 rounded-2xl shadow-2xl" data-ai-connect>
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-3 text-xs">
        <span className="text-muted-foreground">
          {ready.length
            ? "Use the AI you already pay for — no API key — or connect a provider."
            : "Connect any AI provider (or use local models) - your key stays in your OS keychain. Claude Code, Codex and Gemini CLI also work, on your own subscription."}
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          {ready.map((a) => (
            <Button key={a.id} size="xs" variant="secondary" onClick={() => setEngine(a.id)} className="rounded-full px-3" data-ai-connect-agent={a.id} title={`Runs on your ${a.plan} account`}>
              Use {a.name}
            </Button>
          ))}
          <Button size="xs" onClick={onAdd} className="rounded-full px-4" variant={ready.length ? "ghost" : "default"}>
            <HugeiconsIcon icon={Key01Icon} />
            {ready.length ? "API key" : "Connect provider"}
          </Button>
        </span>
      </div>
    </div>
  );
}
