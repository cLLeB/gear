import { EditorImportDialog } from "@/modules/vscode/ImportDialog";
import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { SearchAddon } from "@xterm/addon-search";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PanelImperativeHandle } from "react-resizable-panels";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
	ResizableHandle,
	ResizablePanel,
	ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { consumeLaunchFiles, takeOpenedFolder } from "@/lib/launchDir";
import { useControlBridge } from "@/modules/control";
import { shouldPersistSidebarWidth } from "@/modules/sidebar";
import { quoteShellArg } from "@/lib/shellQuote";
import { fmtShortcut } from "@/lib/platform";
import { isMinimizedViewport } from "@/lib/minimizedViewport";
import { useZoom } from "@/lib/useZoom";
import { AgentNotificationsBridge } from "@/modules/agents";
import {
	type AgentLaunchRequest,
	findAgentLauncher,
	validateAgentLaunchCommand,
} from "@/modules/agents/lib/launcher";
import { AskpassDialog } from "@/modules/git-actions/AskpassDialog";
import { firePendingReviewForSession } from "@/modules/agents/lib/review";
import { useManagedAgentsStore } from "@/modules/agents/store/managedAgentsStore";
import { ensureUsableEngine, useAcpStore } from "@/modules/ai/acp/store";
import {
	AgentRunBridge,
	AiInputBar,
	AiInputBarConnect,
	AiMiniWindow,
	getAllKeys,
	hasAnyKey,
	LocalAgentNotificationsBridge,
	SelectionAskAi,
	useChatStore,
} from "@/modules/ai";
import { AiComposerProvider } from "@/modules/ai/lib/composer";
import { native } from "@/modules/ai/lib/native";
import { redactSensitive } from "@/modules/ai/lib/redact";
import { useAgentsStore } from "@/modules/ai/store/agentsStore";
import { useSnippetsStore } from "@/modules/ai/store/snippetsStore";
import {
	CommandPalette,
	createCommandPaletteActions,
} from "@/modules/command-palette";
import {
	AiDiffStack,
	type EditorPaneHandle,
	EditorStack,
	GitDiffStack,
	NewEditorDialog,
	useApplyEditorFontSize,
} from "@/modules/editor";
import { FileExplorer, type FileExplorerHandle } from "@/modules/explorer";
import {
	listenFsChanged,
	watchAdd,
	watchRemove,
} from "@/modules/explorer/lib/watch";
import {
	type GitHistorySearchHandle,
	GitHistoryStack,
} from "@/modules/git-history";
import {
	Header,
	SearchInline,
	type SearchInlineHandle,
	type SearchTarget,
} from "@/modules/header";
import { MarkdownStack } from "@/modules/markdown";
import { type PreviewPaneHandle, PreviewStack } from "@/modules/preview";
import { RewindPanel, useRewindStore } from "@/modules/rewind";
import { usePreferencesStore } from "@/modules/settings/preferences";
import {
	onKeysChanged,
	setConfirmCloseRunningTerminal,
	setShowHidden,
	setRunSelectedConfig,
	setSidebarPosition,
	setWordWrap,
} from "@/modules/settings/store";
import {
	getEffectiveDefaultModelId,
	useWorkspaceConfigStore,
} from "@/modules/settings/workspaceConfig";
import {
	GlobalHotkeyBridge,
	type ShortcutHandlers,
	type ShortcutId,
	ShortcutsDialog,
	shouldDisablePaneSwapShortcut,
	useGlobalShortcuts,
	useShortcutLabel,
} from "@/modules/shortcuts";
import { SidebarRail, type SidebarViewId } from "@/modules/sidebar";
import { OPEN_SEARCH_EVENT, seedFromSelection } from "@/modules/search/store";
import { SearchPanel, type SearchPanelHandle } from "@/modules/search/SearchPanel";
import { initWrapped, WrappedHost } from "@/modules/wrapped";
import {
	activeRepositoryContextPath,
	gitGraphRepositoryPath,
	repositoryTargetIsPending,
	SourceControlPanel,
	sourceControlRepositoryPath,
	useRepositoryTargeting,
	useSourceControl,
} from "@/modules/source-control";
import {
	SpaceSwitcher,
	useSpacePersistence,
	useSpaces,
	useSpacesBoot,
} from "@/modules/spaces";
import { StatusBar } from "@/modules/statusbar";
import {
	canRun,
	resolveRunSpec,
	RunDock,
	type RunFileOptions,
	RunTrustDialog,
	useRunConfigs,
	useFirstLine,
	useRunFile,
	useRunDock,
	useRunResolver,
} from "@/modules/run";
import { runSelection } from "@/modules/run/runActions";
import { useRunTrustStore } from "@/modules/run/lib/trustPrompt";
import { toast } from "sonner";
import type { SettingsViewTab } from "@/modules/tabs";
import {
	DEFAULT_SPACE_ID,
	MAX_PANES_PER_TAB,
	useTabs,
	useWindowTitle,
	useWorkspaceCwd,
} from "@/modules/tabs";
import {
	clearFocusedTerminal,
	disposeSession,
	findLeafCwd,
	hasLeaf,
	jumpToPrompt,
	leafHasForegroundProcess,
	togglePaneZoom,
	leafIds,
	type PaneBounds,
	type PaneDirection,
	PasteConfirmDialog,
	ptyIdForLeaf,
	respawnSession,
	setBroadcastPeerResolver,
	submitToLeaf,
	type TerminalPaneHandle,
	TerminalStack,
	useAgentActivityStore,
	useTerminalFileDrop,
	whenSessionReady,
	writeToSession,
} from "@/modules/terminal";
import { ThemeProvider, WindowVibrancyBridge } from "@/modules/theme";
import { UpdaterDialog, WhatsNewDialog } from "@/modules/updater";
import {
	getWslHome,
	LOCAL_WORKSPACE,
	useWorkspaceEnvStore,
	type WorkspaceEnv,
	workspaceScopeKey,
} from "@/modules/workspace";
import { SettingsPane } from "@/settings/SettingsPane";
import {
	WORKSPACE_INPUT_TOGGLE_EVENT,
	WorkspaceInputBar,
} from "./components/WorkspaceInputBar";
import { appCloseMessage, useAppCloseGuard } from "./hooks/useAppCloseGuard";
import { samePath } from "@/modules/tabs/lib/samePath";
import { useSplitStore } from "@/modules/tabs/lib/splitView";
import { useSplitView } from "@/modules/tabs/lib/useSplitView";
import { focusOtherSide, splitWithRecent, toggleSplit } from "@/modules/tabs/splitActions";
import { SplitChrome, SplitDropZone } from "@/modules/tabs/SplitChrome";
import { noteTabActivated } from "@/modules/tabs/tabActions";
import { TabSlot } from "@/modules/tabs/TabSlot";
import { registerAppBridge } from "./appBridge";
import { initTimeTracking } from "@/modules/timetrack/TimePane";
import { QuickPickHost } from "@/modules/quick-pick";
import { CompareDialog } from "@/modules/compare/CompareDialog";
import { MergeEditorDialog } from "@/modules/merge/MergeEditorDialog";
import { RebaseEditorDialog } from "@/modules/git-actions/RebaseEditorDialog";
import { DebugPanel } from "@/modules/debug/DebugPanel";
import { TestPanel } from "@/modules/testing/TestPanel";
import { ProblemsPanel } from "@/modules/problems/ProblemsPanel";
import { DatabasePanel } from "@/modules/database/DatabasePanel";
import { ContainersPanel } from "@/modules/containers/ContainersPanel";
import { ExtensionsPanel } from "@/modules/extensions/ExtensionsPanel";
import { RemotePanel } from "@/modules/remote/RemotePanel";
import { K8sPanel } from "@/modules/k8s/K8sPanel";
import { installSaveHook as installK8sSaveHook } from "@/modules/k8s/store";
import { installSaveHook as installRemoteSaveHook } from "@/modules/remote/store";
import { extensionCommandActions } from "@/modules/extensions/actions";
import { allCommands, bootExtensions, installEditorHooks, useExtStore } from "@/modules/extensions/store";
import { isDebugging, isPaused, openLaunchJson, toggleBreakpointAtCursor } from "@/modules/debug/debugActions";
import { debugCommand, startOrContinue, stopDebugging, useDebugStore } from "@/modules/debug/store";
import { goToLinePrompt, goToSymbolCmd } from "@/modules/editor/lib/textTools/commands";
import { getActiveEditor } from "@/modules/editor/lib/activeEditor";
import { InlineEditOverlay } from "@/modules/ai/inline/InlineEditOverlay";
import { AcpNotificationsBridge } from "@/modules/ai/acp/AcpNotificationsBridge";
import { IdeLinkBridge } from "@/modules/ai/acp/IdeLinkBridge";
import { mentionInClaudeCode } from "@/modules/ai/acp/ideMention";
import { openInlineEdit } from "@/modules/ai/inline/inlineEdit";
import { refreshCatalog } from "@/modules/ai/catalog/refresh";
import { CompareRunsDialog } from "@/modules/ai/components/CompareRunsDialog";
import { ContextDialog } from "@/modules/ai/components/ContextDialog";
import { UsageDialog } from "@/modules/ai/components/UsageDialog";
import { startAutoCheck } from "@/modules/ai/lib/autoCheck";
import { startSchedules } from "@/modules/ai/lib/schedules";
import { startKeepAwake } from "@/modules/power/keepAwake";
import { startSettingsSync } from "@/modules/settings/sync/sync";
import { isBusyRun } from "@/modules/ai/store/runsStore";
import { ChatLibrary } from "@/modules/ai/library/ChatLibrary";
import { refreshVersions } from "@/lib/versions";
import { installTerminalFeatures } from "@/modules/terminal/features";
import { useLastCommandStore } from "@/modules/terminal/features/lastCommandStore";

type TuiWaitResult = "ready" | "gone" | "timeout";

async function waitForClaudeTuiReady(
	readBuf: () => string | null,
	timeoutMs = 8000,
): Promise<TuiWaitResult> {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		const buf = readBuf();
		if (buf === null) return "gone";
		if (buf.includes("shortcuts") || buf.includes("? for")) return "ready";
		await new Promise((r) => setTimeout(r, 120));
	}
	return "timeout";
}

function dirname(path: string | null): string | null {
	if (!path) return null;
	const normalized = path.replace(/\\/g, "/");
	const idx = normalized.lastIndexOf("/");
	if (idx <= 0) return normalized;
	return normalized.slice(0, idx);
}

const SIDEBAR_DEFAULT_WIDTH = 260;
const SIDEBAR_MIN_WIDTH = 220;
const SIDEBAR_MAX_WIDTH = 480;
const SIDEBAR_WIDTH_STORAGE_KEY = "Gear.sidebar.width";
const SIDEBAR_VIEW_STORAGE_KEY = "Gear.sidebar.view";
const SIDEBAR_COLLAPSED_STORAGE_KEY = "Gear.sidebar.collapsed";

function readSidebarCollapsed(): boolean {
	try {
		return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "1";
	} catch {
		return false;
	}
}

function clampSidebarWidth(width: number): number {
	return Math.min(
		SIDEBAR_MAX_WIDTH,
		Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)),
	);
}

function readSidebarWidth(): number {
	try {
		const stored = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
		const parsed = stored ? Number.parseInt(stored, 10) : NaN;
		return Number.isFinite(parsed)
			? clampSidebarWidth(parsed)
			: SIDEBAR_DEFAULT_WIDTH;
	} catch {
		return SIDEBAR_DEFAULT_WIDTH;
	}
}

function readSidebarView(): SidebarViewId {
	try {
		const stored = window.localStorage.getItem(SIDEBAR_VIEW_STORAGE_KEY);
		if (stored === "explorer" || stored === "search" || stored === "source-control" || stored === "debug" || stored === "tests" || stored === "problems" || stored === "database" || stored === "containers" || stored === "extensions" || stored === "remote" || stored === "k8s") return stored;
	} catch {
		// ignore
	}
	return "explorer";
}

export default function App() {
	// Session restore lives in useSpacesBoot below. Launching with an explicit
	// directory (CLI/Finder) skips restore and opens that directory instead.
	const [booted, setBooted] = useState(false);
	const markBooted = useCallback(() => setBooted(true), []);

	const {
		tabs,
		activeId,
		setActiveId,
		allocId,
		replaceTabs,
		newTab,
		newBlockTab,
		setActiveSpaceForNewTabs,
		moveTabToSpace,
		reassignSpaceTabs,
		setTabLanguage,
		newAgentTab,
		newAgentGroupTab,
		newPrivateTab,
		openFileTab,
		pinTab,
		newPreviewTab,
		newMarkdownTab,
		openAiDiffTab,
		closeAiDiffTab,
		openGitDiffTab,
		openRunTerminal,
		openCommitHistoryTab,
		openCommitFileDiffTab,
		closeTab,
		updateTab,
		wakeTab,
		selectByIndex,
		setLeafCwd,
		setLeafName,
		reorderTabs,
		focusPane,
		focusNextPaneInTab,
		splitActivePane,
		swapActivePaneInDirection,
		closeActivePane,
		closeOtherTabs,
		closeTabs,
		reopenClosedTab,
		openTerminalLayout,
		breakPaneToTab,
		joinTabInto,
		closePaneByLeaf,
		resetWorkspace,
		openSettingsTab,
	} = useTabs();

	// Mirror `tabs` into a ref so callbacks scheduled with `setTimeout`
	// (e.g. cdInNewTab) read the latest pane state instead of a stale closure.
	const tabsRef = useRef(tabs);
	tabsRef.current = tabs;
	const activeIdRef = useRef(activeId);
	activeIdRef.current = activeId;

	// Confirm before quitting while a terminal still has a running process.
	const { pendingAppClose, confirmAppClose, cancelAppClose } =
		useAppCloseGuard(tabsRef);

	const activeTerminalTab = useMemo(() => {
		const t = tabs.find((x) => x.id === activeId);
		return t && t.kind === "terminal" ? t : null;
	}, [tabs, activeId]);
	const activeLeafId = activeTerminalTab?.activeLeafId ?? null;

	const searchAddons = useRef<Map<number, SearchAddon>>(new Map());
	const [activeSearchAddon, setActiveSearchAddon] =
		useState<SearchAddon | null>(null);
	const searchInlineRef = useRef<SearchInlineHandle | null>(null);
	const searchPanelRef = useRef<SearchPanelHandle | null>(null);
	const terminalRefs = useRef<Map<number, TerminalPaneHandle>>(new Map());
	const editorRefs = useRef<Map<number, EditorPaneHandle>>(new Map());
	const previewRefs = useRef<Map<number, PreviewPaneHandle>>(new Map());
	const [activeEditorHandle, setActiveEditorHandle] =
		useState<EditorPaneHandle | null>(null);
	const [gitHistoryHandle, setGitHistoryHandle] =
		useState<GitHistorySearchHandle | null>(null);
	const { zoomIn, zoomOut, zoomReset } = useZoom();
	useApplyEditorFontSize();
	useTerminalFileDrop();
	const explorerRef = useRef<FileExplorerHandle>(null);
	const explorerReturnFocusRef = useRef<HTMLElement | null>(null);

	const sidebarRef = useRef<PanelImperativeHandle | null>(null);
	const sidebarWidthRef = useRef(readSidebarWidth());
	const sidebarWidthWriteTimerRef = useRef(0);
	const [sidebarView, setSidebarViewState] =
		useState<SidebarViewId>(readSidebarView);
	// Reactive expanded/collapsed state for the sidebar content panel, so the
	// activity rail can reflect which view (if any) is currently visible.
	const [sidebarOpen, setSidebarOpen] = useState(() => !readSidebarCollapsed());
	const persistSidebarView = useCallback((view: SidebarViewId) => {
		setSidebarViewState(view);
		try {
			window.localStorage.setItem(SIDEBAR_VIEW_STORAGE_KEY, view);
		} catch {
			// storage may fail in private mode
		}
	}, []);
	const [initialSidebarCollapsed] = useState(readSidebarCollapsed);
	const collapsedRef = useRef(initialSidebarCollapsed);
	const persistSidebarCollapsed = useCallback((collapsed: boolean) => {
		setSidebarOpen(!collapsed);
		if (collapsedRef.current === collapsed) return;
		collapsedRef.current = collapsed;
		try {
			window.localStorage.setItem(
				SIDEBAR_COLLAPSED_STORAGE_KEY,
				collapsed ? "1" : "0",
			);
		} catch {
			// storage may fail in private mode
		}
	}, []);
	// Minimizing squeezes the panel group below the sidebar's min size, so the
	// panel collapses on its own. Don't record that as the user's choice:
	// remember the sidebar was open and re-expand it once the window is back.
	const sidebarSqueezedRef = useRef(false);
	const onSidebarResize = useCallback(
		(size: { inPixels: number }) => {
			const collapsed = size.inPixels <= 0;
			if (isMinimizedViewport()) {
				if (collapsed && !collapsedRef.current) sidebarSqueezedRef.current = true;
				return;
			}
			if (sidebarSqueezedRef.current) {
				if (!collapsed) {
					sidebarSqueezedRef.current = false;
				} else {
					// The group has measured the restored window by now; expand
					// outside the library's callback, and give up if it won't fit.
					requestAnimationFrame(() => {
						const panel = sidebarRef.current;
						panel?.resize(`${sidebarWidthRef.current}px`);
						if (!panel || panel.getSize().inPixels <= 0) {
							sidebarSqueezedRef.current = false;
							persistSidebarCollapsed(true);
						}
					});
					return;
				}
			}
			persistSidebarCollapsed(collapsed);
		},
		[persistSidebarCollapsed],
	);
	const toggleSidebar = useCallback(() => {
		const p = sidebarRef.current;
		if (!p) return;
		if (p.getSize().asPercentage <= 0) p.expand();
		else p.collapse();
	}, []);
	const cycleSidebarView = useCallback(
		(view: SidebarViewId) => {
			const panel = sidebarRef.current;
			const collapsed = panel ? panel.getSize().asPercentage <= 0 : false;
			if (collapsed) {
				if (panel) panel.resize(`${sidebarWidthRef.current}px`);
				if (view !== sidebarView) persistSidebarView(view);
				if (view === "search") requestAnimationFrame(() => searchPanelRef.current?.focus());
				return;
			}
			if (view === sidebarView) {
				panel?.collapse();
				return;
			}
			persistSidebarView(view);
			if (view === "search") requestAnimationFrame(() => searchPanelRef.current?.focus());
		},
		[persistSidebarView, sidebarView],
	);
	// Debugger: show the Debug view when a session starts, badge paused sessions,
	// and open (creating if needed) .vscode/launch.json on request.
	const debugPaused = useDebugStore((st) => st.sessions.filter((e) => e.state.status === "stopped").length);
	useEffect(() => initTimeTracking(), []);
	useEffect(() => initWrapped(), []);

	useEffect(() => {
		const show = () => {
			const panel = sidebarRef.current;
			if (panel && panel.getSize().asPercentage <= 0) panel.resize(`${sidebarWidthRef.current}px`);
			persistSidebarView("debug");
		};
		const openLaunch = () => void openLaunchJson();
		const showTests = () => {
			const panel = sidebarRef.current;
			if (panel && panel.getSize().asPercentage <= 0) panel.resize(`${sidebarWidthRef.current}px`);
			persistSidebarView("tests");
		};
		window.addEventListener("gear:show-testing-panel", showTests);
		const showProblems = () => {
			const panel = sidebarRef.current;
			if (panel && panel.getSize().asPercentage <= 0) panel.resize(`${sidebarWidthRef.current}px`);
			persistSidebarView("problems");
		};
		window.addEventListener("gear:show-problems-panel", showProblems);
		const showDb = () => {
			const panel = sidebarRef.current;
			if (panel && panel.getSize().asPercentage <= 0) panel.resize(`${sidebarWidthRef.current}px`);
			persistSidebarView("database");
		};
		window.addEventListener("gear:show-database-panel", showDb);
		const showContainers = () => {
			const panel = sidebarRef.current;
			if (panel && panel.getSize().asPercentage <= 0) panel.resize(`${sidebarWidthRef.current}px`);
			persistSidebarView("containers");
		};
		window.addEventListener("gear:show-containers-panel", showContainers);
		const showExtensions = () => {
			const panel = sidebarRef.current;
			if (panel && panel.getSize().asPercentage <= 0) panel.resize(`${sidebarWidthRef.current}px`);
			persistSidebarView("extensions");
		};
		window.addEventListener("gear:show-extensions-panel", showExtensions);
		const showRemote = () => {
			const panel = sidebarRef.current;
			if (panel && panel.getSize().asPercentage <= 0) panel.resize(`${sidebarWidthRef.current}px`);
			persistSidebarView("remote");
		};
		window.addEventListener("gear:show-remote-panel", showRemote);
		const showK8s = () => {
			const panel = sidebarRef.current;
			if (panel && panel.getSize().asPercentage <= 0) panel.resize(`${sidebarWidthRef.current}px`);
			persistSidebarView("k8s");
		};
		window.addEventListener("gear:show-k8s-panel", showK8s);
		window.addEventListener("gear:show-debug-panel", show);
		window.addEventListener("gear:open-launch-json", openLaunch);
		return () => {
			window.removeEventListener("gear:show-debug-panel", show);
			window.removeEventListener("gear:show-testing-panel", showTests);
			window.removeEventListener("gear:show-problems-panel", showProblems);
			window.removeEventListener("gear:show-database-panel", showDb);
			window.removeEventListener("gear:show-containers-panel", showContainers);
			window.removeEventListener("gear:show-extensions-panel", showExtensions);
			window.removeEventListener("gear:show-remote-panel", showRemote);
			window.removeEventListener("gear:show-k8s-panel", showK8s);
			window.removeEventListener("gear:open-launch-json", openLaunch);
		};
	}, [persistSidebarView]);
	const persistSidebarWidth = useCallback(
		(next: number, isUserInteraction: boolean) => {
			if (!shouldPersistSidebarWidth(next, isUserInteraction)) return;
			sidebarWidthRef.current = next;
			if (sidebarWidthWriteTimerRef.current) {
				window.clearTimeout(sidebarWidthWriteTimerRef.current);
			}
			sidebarWidthWriteTimerRef.current = window.setTimeout(() => {
				sidebarWidthWriteTimerRef.current = 0;
				try {
					window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(next));
				} catch {
					// ignore
				}
			}, 200);
		},
		[],
	);
	useEffect(() => {
		return () => {
			if (sidebarWidthWriteTimerRef.current) {
				window.clearTimeout(sidebarWidthWriteTimerRef.current);
			}
		};
	}, []);

	// Ctrl/Cmd+Shift+F: show the Search view and focus its box.
	const findInFiles = useCallback(() => {
		const panel = sidebarRef.current;
		if (panel && panel.getSize().asPercentage <= 0) panel.resize(`${sidebarWidthRef.current}px`);
		seedFromSelection();
		if (sidebarView !== "search") persistSidebarView("search");
		requestAnimationFrame(() => searchPanelRef.current?.focus());
	}, [persistSidebarView, sidebarView]);
	useEffect(() => {
		window.addEventListener(OPEN_SEARCH_EVENT, findInFiles);
		return () => window.removeEventListener(OPEN_SEARCH_EVENT, findInFiles);
	}, [findInFiles]);

	const toggleExplorerFocus = useCallback(() => {
		const explorer = explorerRef.current;
		const panel = sidebarRef.current;
		const collapsed = panel ? panel.getSize().asPercentage <= 0 : false;
		if (sidebarView !== "explorer" || collapsed) {
			if (panel && collapsed) panel.resize(`${sidebarWidthRef.current}px`);
			if (sidebarView !== "explorer") persistSidebarView("explorer");
			const active = document.activeElement;
			explorerReturnFocusRef.current =
				active instanceof HTMLElement && active !== document.body
					? active
					: null;
			requestAnimationFrame(() => explorerRef.current?.focus());
			return;
		}
		if (!explorer) return;
		if (explorer.isFocused()) {
			const target = explorerReturnFocusRef.current;
			explorerReturnFocusRef.current = null;
			if (target && document.body.contains(target)) {
				target.focus();
			} else {
				(document.activeElement as HTMLElement | null)?.blur?.();
			}
			return;
		}
		const active = document.activeElement;
		explorerReturnFocusRef.current =
			active instanceof HTMLElement && active !== document.body ? active : null;
		explorer.focus();
	}, [persistSidebarView, sidebarView]);

	const [home, setHome] = useState<string | null>(null);
	const [pendingCloseTab, setPendingCloseTab] = useState<number | null>(null);
	const [dontAskRunningClose, setDontAskRunningClose] = useState(false);
	const [pendingTerminalCloseTab, setPendingTerminalCloseTab] = useState<
		number | null
	>(null);
	const workspaceEnv = useWorkspaceEnvStore((s) => s.env);
	const setWorkspaceEnv = useWorkspaceEnvStore((s) => s.setEnv);
	const [launchCwd, setLaunchCwd] = useState<string | null>(null);

	// ── Spaces (in-session tab groups) ─────────────────────────────────────────
	const activeSpaceId = useSpaces((s) => s.activeId) ?? DEFAULT_SPACE_ID;
	const activeSpaceIdRef = useRef(activeSpaceId);
	activeSpaceIdRef.current = activeSpaceId;
	const [switcherOpen, setSwitcherOpen] = useState(false);


	// Only the active space's tabs appear in the tab strip; all tabs stay mounted
	// so switching spaces never tears down a background terminal's PTY.
	// The space's Run terminal lives in the Run panel, not the strip.
	const spaceTabs = useMemo(
		() =>
			tabs.filter(
				(t) =>
					(t.spaceId ?? DEFAULT_SPACE_ID) === activeSpaceId &&
					!(t.kind === "terminal" && t.run),
			),
		[tabs, activeSpaceId],
	);
	const mainTabs = useMemo(
		() => tabs.filter((t) => !(t.kind === "terminal" && t.run)),
		[tabs],
	);

	useEffect(() => {
		setActiveSpaceForNewTabs(activeSpaceId);
		const inSpace = tabsRef.current.filter(
			(t) =>
				(t.spaceId ?? DEFAULT_SPACE_ID) === activeSpaceId &&
				!(t.kind === "terminal" && t.run),
		);
		if (inSpace.length > 0 && !inSpace.some((t) => t.id === activeId)) {
			const kept = useSplitStore.getState().splits[activeSpaceId];
			const last = kept && inSpace.find((t) => t.id === kept[kept.focus]);
			setActiveId((last ?? inSpace[inSpace.length - 1]).id);
		}
	}, [activeSpaceId, activeId, setActiveSpaceForNewTabs, setActiveId]);

	const handleNewSpace = useCallback(() => {
		const st = useSpaces.getState();
		const meta = st.create({
			name: `Space ${st.spaces.length + 1}`,
			root: null,
			env: workspaceEnv,
		});
		setActiveSpaceForNewTabs(meta.id);
		st.setActive(meta.id);
		newTab();
	}, [workspaceEnv, setActiveSpaceForNewTabs, newTab]);

	const handleDeleteSpace = useCallback(
		(id: string) => {
			const next = useSpaces.getState().remove(id);
			if (!next) return; // refuses to delete the last space
			reassignSpaceTabs(id, next);
		},
		[reassignSpaceTabs],
	);

	const handleNewTabInSpace = useCallback(
		(spaceId: string) => {
			useSpaces.getState().setActive(spaceId);
			setActiveSpaceForNewTabs(spaceId);
			newTab();
		},
		[newTab, setActiveSpaceForNewTabs],
	);

	const handleJumpTab = useCallback(
		(tabId: number) => {
			const t = tabsRef.current.find((x) => x.id === tabId);
			if (!t) return;
			setActiveId(tabId);
			useSpaces.getState().setActive(t.spaceId ?? DEFAULT_SPACE_ID);
			setSwitcherOpen(false);
		},
		[setActiveId],
	);

	const handleMoveTabToSpace = useCallback(
		(tabId: number, targetSpaceId: string) => {
			moveTabToSpace(tabId, targetSpaceId);
			useSpaces.getState().setActive(targetSpaceId);
		},
		[moveTabToSpace],
	);

	// Dropping a tab onto another tab: if they're in different spaces, move the
	// dragged tab into the target's space (drag-to-organize across spaces).
	const handleReorderTabAcrossSpaces = useCallback(
		(tabId: number, targetTabId: number) => {
			const all = tabsRef.current;
			const moved = all.find((t) => t.id === tabId);
			const target = all.find((t) => t.id === targetTabId);
			if (!moved || !target) return;
			const targetSpace = target.spaceId ?? DEFAULT_SPACE_ID;
			if ((moved.spaceId ?? DEFAULT_SPACE_ID) !== targetSpace) {
				moveTabToSpace(tabId, targetSpace);
				useSpaces.getState().setActive(targetSpace);
			}
		},
		[moveTabToSpace],
	);
	const [launchCwdResolved, setLaunchCwdResolved] = useState(false);
	const [pendingDeleteTabs, setPendingDeleteTabs] = useState<number[] | null>(
		null,
	);
	const [homeResolved, setHomeResolved] = useState(false);
	useEffect(() => {
		homeDir()
			.then(async (p) => {
				const normalized = p.replace(/\\/g, "/");
				setHome(normalized);
				try {
					await native.workspaceAuthorize(normalized);
				} catch {
					// Bootstrap already authorizes home from Rust; ignore.
				}
			})
			.catch(() => setHome(null))
			.finally(() => setHomeResolved(true));
	}, []);

	const switchWorkspace = useCallback(
		async (env: WorkspaceEnv) => {
			if (
				env.kind === workspaceEnv.kind &&
				(env.kind === "local" ||
					(workspaceEnv.kind === "wsl" && env.distro === workspaceEnv.distro))
			) {
				return;
			}
			const dirty = tabsRef.current.some((t) => t.kind === "editor" && t.dirty);
			if (dirty) {
				window.alert(
					"Save or close unsaved editor tabs before switching workspace.",
				);
				return;
			}

			let nextHome: string | null = null;
			try {
				if (env.kind === "wsl") {
					nextHome = await getWslHome(env.distro);
				} else {
					nextHome = (await homeDir()).replace(/\\/g, "/");
				}
			} catch (e) {
				window.alert(String(e));
				return;
			}

			for (const id of liveLeavesRef.current) disposeSession(id);
			searchAddons.current.clear();
			terminalRefs.current.clear();
			editorRefs.current.clear();
			previewRefs.current.clear();
			setActiveSearchAddon(null);
			setActiveEditorHandle(null);
			setWorkspaceEnv(env.kind === "local" ? LOCAL_WORKSPACE : env);
			setHome(nextHome);
			setLaunchCwd(nextHome);
			if (nextHome) {
				try {
					await native.workspaceAuthorize(nextHome);
				} catch {
					// Non-fatal — git panel will surface "not authorized" if needed.
				}
			}
			resetWorkspace(nextHome ?? undefined);
		},
		[workspaceEnv, setWorkspaceEnv, resetWorkspace],
	);
	useEffect(() => {
		native
			.workspaceCurrentDir()
			.then(setLaunchCwd)
			.catch(() => setLaunchCwd(null))
			.finally(() => setLaunchCwdResolved(true));
	}, []);

	useEffect(() => {
		setBroadcastPeerResolver((leafId) => {
			const tab = tabsRef.current.find(
				(t) => t.kind === "terminal" && hasLeaf(t.paneTree, leafId),
			);
			if (!tab || tab.kind !== "terminal") return [];
			return leafIds(tab.paneTree);
		});
	}, []);

	// ── Session restore ────────────────────────────────────────────────────────
	// Adopts a restored space's workspace env without tearing anything down —
	// unlike switchWorkspace, there are no live sessions yet at boot. Returns the
	// env's home so the fresh-tab fallback can land in the right filesystem.
	const adoptWorkspaceEnv = useCallback(
		async (env: WorkspaceEnv): Promise<string | null> => {
			setWorkspaceEnv(env.kind === "local" ? LOCAL_WORKSPACE : env);
			if (env.kind !== "wsl") return null;
			try {
				const wslHome = await getWslHome(env.distro);
				setHome(wslHome);
				return wslHome;
			} catch {
				// Distro gone or WSL not running — fall back to the local home.
				return null;
			}
		},
		[setWorkspaceEnv],
	);

	const split = useSplitView({
		tabs,
		activeId,
		spaceId: activeSpaceId,
		setActiveId,
		wakeTab,
	});

	useSpacesBoot({
		ready: launchCwdResolved && homeResolved,
		launchCwd,
		home,
		allocId,
		replaceTabs,
		markBooted,
		setActiveSpaceForNewTabs,
		adoptWorkspaceEnv,
	});

	useSpacePersistence({ tabs, activeId, activeSpaceId, enabled: booted });

	// Listen for openSettingsWindow() calls from any module.
	useEffect(() => {
		const handler = (e: Event) => {
			const section = (e as CustomEvent<string | null>).detail ?? undefined;
			openSettingsTab(section);
		};
		window.addEventListener("Gear:open-settings", handler);
		return () => window.removeEventListener("Gear:open-settings", handler);
	}, [openSettingsTab]);

	const [shortcutsOpen, setShortcutsOpen] = useState(false);
	const [zenMode, setZenMode] = useState(false);
	const zenModeLabel = fmtShortcut(
		...useShortcutLabel("view.zenMode").split(" ").filter(Boolean),
	);
	const [newEditorOpen, setNewEditorOpen] = useState(false);
	const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
	// "Go to file" (Cmd+P, Ctrl+Shift+O) opens the palette; every other opening shows commands.
	const [paletteFiles, setPaletteFiles] = useState(false);
	useEffect(() => {
		if (!commandPaletteOpen) setPaletteFiles(false);
	}, [commandPaletteOpen]);
	const miniOpen = useChatStore((s) => s.mini.open);
	const openMini = useChatStore((s) => s.openMini);
	const closeMini = useChatStore((s) => s.closeMini);
	const aiDock = useChatStore((s) => s.dock);
	const toggleMini = useChatStore((s) => s.toggleMini);
	const focusInput = useChatStore((s) => s.focusInput);
	const openPanel = useChatStore((s) => s.openPanel);
	const panelOpen = useChatStore((s) => s.panelOpen);
	const apiKeys = useChatStore((s) => s.apiKeys);
	const setApiKeys = useChatStore((s) => s.setApiKeys);
	const setSelectedModelId = useChatStore((s) => s.setSelectedModelId);
	const setLive = useChatStore((s) => s.setLive);
	const respondToApproval = useChatStore((s) => s.respondToApproval);
	const lmstudioModelId = usePreferencesStore((s) => s.lmstudioModelId);
	const lmstudioBaseURL = usePreferencesStore((s) => s.lmstudioBaseURL);
	const mlxModelId = usePreferencesStore((s) => s.mlxModelId);
	const mlxBaseURL = usePreferencesStore((s) => s.mlxBaseURL);
	const ollamaModelId = usePreferencesStore((s) => s.ollamaModelId);
	const ollamaBaseURL = usePreferencesStore((s) => s.ollamaBaseURL);
	const openaiCompatibleModelId = usePreferencesStore(
		(s) => s.openaiCompatibleModelId,
	);
	const openaiCompatibleBaseURL = usePreferencesStore(
		(s) => s.openaiCompatibleBaseURL,
	);
	const openrouterModelId = usePreferencesStore((s) => s.openrouterModelId);
	const hasLocalModel =
		(lmstudioBaseURL.trim().length > 0 && lmstudioModelId.trim().length > 0) ||
		(mlxBaseURL.trim().length > 0 && mlxModelId.trim().length > 0) ||
		(ollamaBaseURL.trim().length > 0 && ollamaModelId.trim().length > 0) ||
		(openaiCompatibleBaseURL.trim().length > 0 &&
			openaiCompatibleModelId.trim().length > 0) ||
		openrouterModelId.trim().length > 0;
	// Claude Code, Codex or Gemini CLI on the user's subscription need no key.
	const agentEngine = useAcpStore((s) => s.engine) !== "gear";
	const hasComposer = hasAnyKey(apiKeys) || hasLocalModel || agentEngine;

	const [keysLoaded, setKeysLoaded] = useState(false);
	const keysReady = useRef(false);
	keysReady.current = keysLoaded;
	// Once keys are known: with none (and no local model), an installed Claude
	// Code / Codex / Gemini CLI becomes the engine, so the AI panel just works.
	useEffect(() => {
		if (keysLoaded) void ensureUsableEngine(hasAnyKey(apiKeys) || hasLocalModel);
	}, [keysLoaded, apiKeys, hasLocalModel]);
	useEffect(() => startAutoCheck(), []);
	useEffect(() => startKeepAwake(), []);
	useEffect(() => startSettingsSync(), []);
	// Prompts the user set to repeat or to run at a time.
	useEffect(
		() =>
			startSchedules({
				exists: (id) => useChatStore.getState().sessions.some((s) => s.id === id),
				idle: (id) => !isBusyRun(id),
				ready: () => useChatStore.getState().sessionsHydrated && keysReady.current,
				here: () => useChatStore.getState().live.getWorkspaceRoot(),
			}),
		[],
	);
	// Keep the model catalog current: on start, when keys change, and every few hours.
	useEffect(() => {
		if (!keysLoaded) return;
		void refreshCatalog({ keys: apiKeys });
		void refreshVersions();
		const timer = setInterval(() => void refreshCatalog({ keys: useChatStore.getState().apiKeys }), 3 * 60 * 60 * 1000);
		return () => clearInterval(timer);
	}, [keysLoaded, apiKeys]);
	useEffect(() => {
		let alive = true;
		const reload = () => {
			void getAllKeys().then((keys) => {
				if (!alive) return;
				setApiKeys(keys);
				setKeysLoaded(true);
			});
		};
		reload();
		const unlistenP = onKeysChanged(reload);
		return () => {
			alive = false;
			void unlistenP.then((fn) => fn());
		};
	}, [setApiKeys]);

	// Hydrate the cross-window preference store and mirror the default model
	// into chatStore so the dropdown reflects what the user picked in Settings.
	const initPrefs = usePreferencesStore((s) => s.init);
	const prefDefaultModel = usePreferencesStore((s) => s.defaultModelId);
	const prefsHydrated = usePreferencesStore((s) => s.hydrated);
	const wordWrap = usePreferencesStore((s) => s.wordWrap);
	const sidebarPosition = usePreferencesStore((s) => s.sidebarPosition);
	const wsConfig = useWorkspaceConfigStore((s) => s.config);
	useEffect(() => {
		void initPrefs();
	}, [initPrefs]);
	useEffect(() => {
		if (!prefsHydrated) return;
		setSelectedModelId(getEffectiveDefaultModelId(prefDefaultModel));
	}, [prefsHydrated, prefDefaultModel, wsConfig, setSelectedModelId]);

	const hydrateSessions = useChatStore((s) => s.hydrateSessions);
	const activeSessionId = useChatStore((s) => s.activeSessionId);
	useEffect(() => {
		void hydrateSessions();
		void useAgentsStore.getState().hydrate();
		void useSnippetsStore.getState().hydrate();
	}, [hydrateSessions]);

	useEffect(() => {
		if (activeSessionId) firePendingReviewForSession(activeSessionId);
	}, [activeSessionId]);

	const activeTab = tabs.find((t) => t.id === activeId);
	const isTerminalTab = activeTab?.kind === "terminal";
	const isBlockTab =
		activeTab?.kind === "terminal" && activeTab.blocks === true;
	const blockLeafId =
		activeTab?.kind === "terminal" && activeTab.blocks === true
			? activeTab.activeLeafId
			: null;
	const isEditorTab = activeTab?.kind === "editor";
	const isGitHistoryTab = activeTab?.kind === "git-history";
	const settingsTab = tabs.find((t) => t.kind === "settings") as
		| SettingsViewTab
		| undefined;

	// When an AI diff is approved (write_file applied to disk), reload any
	// open editor tabs for that path so the user sees the new content. We
	// track which approvalIds we've already handled to fire the reload only
	// once per applied diff.
	const appliedDiffsRef = useRef<Set<string>>(new Set());
	useEffect(() => {
		for (const t of tabs) {
			if (t.kind !== "ai-diff") continue;
			if (t.status !== "approved") continue;
			if (appliedDiffsRef.current.has(t.approvalId)) continue;
			appliedDiffsRef.current.add(t.approvalId);
			for (const e of tabs) {
				if (e.kind !== "editor") continue;
				if (e.path !== t.path) continue;
				editorRefs.current.get(e.id)?.reload();
			}
		}
	}, [tabs]);

	useEffect(() => {
		type FileWrittenPayload = { path: string; source?: string };
		const unlistenPromise =
			getCurrentWebviewWindow().listen<FileWrittenPayload>(
				"fs:file-written",
				(event) => {
					if (event.payload.source === "editor") return;
					const normalizedPath = event.payload.path.replace(/\\/g, "/");
					const currentTabs = tabsRef.current;
					for (const t of currentTabs) {
						if (t.kind !== "editor") continue;
						if (t.path.replace(/\\/g, "/") === normalizedPath) {
							editorRefs.current.get(t.id)?.reload();
						}
					}
				},
			);
		return () => {
			void unlistenPromise.then((un) => un());
		};
	}, []);

	// Watch parent dirs of open files so external changes trigger reload.
	const editorWatchRef = useRef<Set<string>>(new Set());
	useEffect(() => {
		const newDirs = new Set<string>();
		for (const t of tabs) {
			if (t.kind === "editor" || t.kind === "markdown") {
				const d = dirname(t.path);
				if (d) newDirs.add(d);
			}
		}
		const added = [...newDirs].filter((d) => !editorWatchRef.current.has(d));
		const removed = [...editorWatchRef.current].filter((d) => !newDirs.has(d));
		if (added.length > 0) watchAdd(added);
		if (removed.length > 0) watchRemove(removed);
		editorWatchRef.current = newDirs;
	}, [tabs]);

	useEffect(() => {
		let unlisten: (() => void) | undefined;
		listenFsChanged((paths) => {
			const currentTabs = tabsRef.current;
			for (const changed of paths) {
				const norm = changed.replace(/\\/g, "/");
				for (const t of currentTabs) {
					if (t.kind !== "editor") continue;
					if (t.path.replace(/\\/g, "/") === norm) {
						editorRefs.current.get(t.id)?.reload();
					}
				}
			}
		})
			.then((u) => {
				unlisten = u;
			})
			.catch(() => {});
		return () => unlisten?.();
	}, []);

	const { explorerRoot, inheritedCwdForNewTab } = useWorkspaceCwd(
		activeTab,
		tabs,
		launchCwd ?? home,
	);

	useWindowTitle(activeTab, explorerRoot);

	useEffect(() => {
		void useWorkspaceConfigStore.getState().load(explorerRoot);
	}, [explorerRoot]);

	useEffect(() => {
		setActiveSearchAddon(
			activeLeafId !== null
				? (searchAddons.current.get(activeLeafId) ?? null)
				: null,
		);
		setActiveEditorHandle(editorRefs.current.get(activeId) ?? null);
	}, [activeId, activeLeafId]);

	const handleSearchReady = useCallback(
		(leafId: number, addon: SearchAddon) => {
			searchAddons.current.set(leafId, addon);
			if (leafId === activeLeafId) setActiveSearchAddon(addon);
		},
		[activeLeafId],
	);

	const disposeTab = useCallback(
		(id: number) => {
			// Terminal-leaf-keyed maps (terminalRefs/searchAddons) are pruned by
			// the effect below as the pane tree changes; only the tab-id-keyed
			// handles need explicit cleanup here.
			editorRefs.current.delete(id);
			previewRefs.current.delete(id);
			closeTab(id);
		},
		[closeTab],
	);

	// Drives session disposal off the pane tree, not React lifecycles —
	// split/unsplit re-mount components but the leaf is still live.
	const liveLeavesRef = useRef<Set<number>>(new Set());
	useEffect(() => {
		const live = new Set<number>();
		for (const t of tabs) {
			if (t.kind === "terminal") {
				for (const id of leafIds(t.paneTree)) live.add(id);
			}
		}
		for (const id of liveLeavesRef.current) {
			if (!live.has(id)) disposeSession(id);
		}
		liveLeavesRef.current = live;
		for (const k of [...terminalRefs.current.keys()])
			if (!live.has(k)) terminalRefs.current.delete(k);
		for (const k of [...searchAddons.current.keys()])
			if (!live.has(k)) searchAddons.current.delete(k);
	}, [tabs]);

	// Looking at the tab is answering it: clear any agent "attention" badge on
	// the panes that just became visible, so the marker doesn't outlive the
	// prompt that raised it.
	useEffect(() => {
		const tab = tabsRef.current.find((t) => t.id === activeId);
		if (tab?.kind !== "terminal") return;
		const ptyIds = leafIds(tab.paneTree).flatMap((leafId) => {
			const ptyId = ptyIdForLeaf(leafId);
			return ptyId === null ? [] : [ptyId];
		});
		useAgentActivityStore.getState().acknowledgeAttention(ptyIds);
	}, [activeId]);

	const handleClose = useCallback(
		async (id: number) => {
			const t = tabs.find((x) => x.id === id);
			if (t?.kind === "editor" && t.dirty) {
				setPendingCloseTab(id);
				return;
			}
			if (t?.kind === "terminal" && usePreferencesStore.getState().confirmCloseRunningTerminal) {
				const leaves = leafIds(t.paneTree);
				const checks = await Promise.all(leaves.map(leafHasForegroundProcess));
				if (checks.some(Boolean)) {
					setPendingTerminalCloseTab(id);
					return;
				}
			}
			disposeTab(id);
		},
		[tabs, disposeTab],
	);

	const confirmClose = useCallback(() => {
		if (pendingCloseTab !== null) {
			disposeTab(pendingCloseTab);
			setPendingCloseTab(null);
		}
	}, [pendingCloseTab, disposeTab]);

	const cancelClose = useCallback(() => {
		setPendingCloseTab(null);
	}, []);

	const cycleTab = useCallback(
		(delta: 1 | -1) => {
			if (tabs.length < 2) return;
			const idx = tabs.findIndex((t) => t.id === activeId);
			const nextIdx = (idx + delta + tabs.length) % tabs.length;
			setActiveId(tabs[nextIdx].id);
		},
		[tabs, activeId, setActiveId],
	);

	const captureActiveSelection = useCallback((): string | null => {
		const t = tabs.find((x) => x.id === activeId);
		if (!t) return null;
		if (t.kind === "terminal") {
			const lid = t.activeLeafId;
			return terminalRefs.current.get(lid)?.getSelection() ?? null;
		}
		if (t.kind === "editor") {
			return editorRefs.current.get(activeId)?.getSelection() ?? null;
		}
		return null;
	}, [tabs, activeId]);

	const togglePanelAndFocus = useCallback(() => {
		if (!hasComposer) {
			// Nothing configured yet: use an installed subscription agent before
			// sending anyone to Settings.
			void ensureUsableEngine(false).then((engine) => {
				if (engine && engine !== "gear") {
					openMini();
					openPanel();
					focusInput(null);
				} else {
					openSettingsTab("models");
				}
			});
			return;
		}
		if (miniOpen) {
			closeMini();
			useChatStore.getState().closePanel();
		} else {
			openMini();
			openPanel();
			focusInput(null);
		}
	}, [miniOpen, openMini, closeMini, openPanel, focusInput, hasComposer, openSettingsTab]);

	const attachSelection = useChatStore((s) => s.attachSelection);

	const handleAttachFileToAgent = useCallback(
		(path: string) => {
			// Dispatch a window event the composer listens for. Same pattern as
			// selections — keeps file-explorer decoupled from the AI module.
			window.dispatchEvent(
				new CustomEvent<string>("Gear:ai-attach-file", { detail: path }),
			);
			openPanel();
			focusInput(null);
		},
		[openPanel, focusInput],
	);

	const askFromSelection = useCallback(
		(prefix = "") => {
			const selection = captureActiveSelection();
			if (!selection || !selection.trim()) {
				focusInput(null);
				return;
			}
			const source: "terminal" | "editor" =
				activeTab?.kind === "editor" ? "editor" : "terminal";
			const text = prefix ? `${prefix}${selection}` : selection;
			attachSelection(text, source);
		},
		[captureActiveSelection, focusInput, attachSelection, activeTab],
	);

	const [askPopup, setAskPopup] = useState<{ x: number; y: number } | null>(
		null,
	);

	useEffect(() => {
		const isInsideAi = (t: EventTarget | null) => {
			const el = t as HTMLElement | null;
			if (!el) return false;
			return !!(
				el.closest("[data-selection-ask-ai]") ||
				el.closest("[data-ai-input-bar]") ||
				el.closest("[data-ai-mini-window]")
			);
		};

		const onDown = (e: MouseEvent) => {
			if (isInsideAi(e.target)) return;
			setAskPopup(null);
		};
		const onUp = (e: MouseEvent) => {
			if (isInsideAi(e.target)) return;
			const el = e.target as HTMLElement | null;
			const inContentArea = el?.closest?.(".xterm, .cm-editor");
			if (!inContentArea) return;
			// Defer one tick so xterm/CodeMirror finalize the selection.
			setTimeout(() => {
				const text = captureActiveSelection();
				if (text && text.trim().length > 0) {
					setAskPopup({ x: e.clientX, y: e.clientY });
				} else {
					setAskPopup(null);
				}
			}, 0);
		};

		document.addEventListener("mousedown", onDown);
		document.addEventListener("mouseup", onUp);
		return () => {
			document.removeEventListener("mousedown", onDown);
			document.removeEventListener("mouseup", onUp);
		};
	}, [captureActiveSelection]);

	const onAskFromSelection = useCallback(
		(prefix = "") => {
			askFromSelection(prefix);
			setAskPopup(null);
		},
		[askFromSelection],
	);

	const openNewTab = useCallback(
		(shellPath?: string) => {
			newTab(inheritedCwdForNewTab(), shellPath);
		},
		[newTab, inheritedCwdForNewTab],
	);

	const openNewPrivateTab = useCallback(() => {
		newPrivateTab(inheritedCwdForNewTab());
	}, [newPrivateTab, inheritedCwdForNewTab]);

	/** Open a tab pre-split into N panes and start the agent in each one. */
	const launchAgentGroup = useCallback(
		(request: AgentLaunchRequest) => {
			const command = validateAgentLaunchCommand(request.command);
			if (!command.ok) return;
			const launcher = findAgentLauncher(request.agent);
			const title =
				request.instances === 1
					? launcher.label
					: `${launcher.label} × ${request.instances}`;
			const { leafIds: agentLeafIds } = newAgentGroupTab(
				inheritedCwdForNewTab(),
				title,
				request.instances,
			);
			// Installed once for the whole group, and awaited before the first
			// command so the agent picks the hooks up on startup.
			const hooksReady = launcher.supportsHooks
				? invoke("agent_enable_hooks", { agent: request.agent }).catch(
						(error) => {
							console.warn(
								`[gear] could not enable ${request.agent} notifications:`,
								error,
							);
						},
					)
				: Promise.resolve();

			for (const leafId of agentLeafIds) {
				void (async () => {
					await Promise.all([whenSessionReady(leafId), hooksReady]);
					if (!writeToSession(leafId, `${command.command}\r`)) {
						console.error(
							`[gear] agent terminal ${leafId} closed before launch`,
						);
					}
				})();
			}
		},
		[inheritedCwdForNewTab, newAgentGroupTab],
	);

	const openBlockTab = useCallback(
		(shellPath?: string) => {
			newBlockTab(inheritedCwdForNewTab(), shellPath);
		},
		[newBlockTab, inheritedCwdForNewTab],
	);

	const sendCd = useCallback(
		(path: string) => {
			if (activeLeafId === null) return;
			const term = terminalRefs.current.get(activeLeafId);
			if (!term) return;
			term.write(`cd ${quoteShellArg(path)}\r`);
			term.focus();
		},
		[activeLeafId],
	);

	const cdInNewTab = useCallback(
		(path: string) => {
			const tabId = newTab(path);
			setTimeout(() => {
				const tab = tabsRef.current.find((x) => x.id === tabId);
				if (!tab || tab.kind !== "terminal") return;
				const t = terminalRefs.current.get(tab.activeLeafId);
				if (!t) return;
				t.write(`cd ${quoteShellArg(path)}\r`);
				t.focus();
			}, 80);
		},
		[newTab],
	);

	const handleOpenFile = useCallback(
		(path: string, pin?: boolean): number | null => {
			// Markdown opens rendered by default; the preview has an "Edit raw"
			// button that reopens it in the code editor.
			const ext = path.split(".").pop()?.toLowerCase();
			if (!path.startsWith("gear-") && (ext === "md" || ext === "markdown")) {
				return newMarkdownTab(path) ?? null;
			}
			// Explorer defaults to preview (pin=false); explicit actions like
			// context-menu "Open" pass pin=true for a persistent tab.
			// We default to pin=true so files open in new persistent tabs instead of replacing.
			return openFileTab(path, pin ?? true) ?? null;
		},
		[openFileTab, newMarkdownTab],
	);

	// Register OS-level "open with" event listeners immediately so no event is
	// missed between app start and boot completing.
	useEffect(() => {
		let cancelled = false;
		let unlistenFile: (() => void) | undefined;
		let unlistenDir: (() => void) | undefined;

		import("@tauri-apps/api/event").then(({ listen }) => {
			if (cancelled) return;
			listen<string>("gear:launch-file", (event) => {
				const id = handleOpenFile(event.payload, true);
				if (id != null) setActiveId(id);
			}).then((un) => {
				// Unmounted while subscribing: drop it, or it lingers forever.
				if (cancelled) un();
				else unlistenFile = un;
			});
			listen<string>("gear:launch-dir", (event) => {
				cdInNewTab(event.payload);
			}).then((un) => {
				if (cancelled) un();
				else unlistenDir = un;
			});
		});

		return () => {
			cancelled = true;
			unlistenFile?.();
			unlistenDir?.();
		};
	}, [handleOpenFile, cdInNewTab, setActiveId]);

	// Drain files passed via OS "Open With" on first launch. Must wait until
	// booted so useSpacesBoot's replaceTabs() doesn't wipe the opened tabs.
	useEffect(() => {
		if (!booted) return;
		let cancelled = false;
		void consumeLaunchFiles().then((paths) => {
			if (cancelled) return;
			for (const path of paths) {
				const id = handleOpenFile(path, true);
				if (id != null) setActiveId(id);
			}
			// Started on a folder ("Open in Gear") with earlier tabs restored:
			// a terminal there, unless the tab shown already is one.
			const folder = paths.length ? undefined : takeOpenedFolder();
			if (!folder) return;
			const active = tabsRef.current.find((t) => t.id === activeIdRef.current);
			const here = active?.kind === "terminal" ? findLeafCwd(active.paneTree, active.activeLeafId) : undefined;
			const bare = (p: string) => p.replace(/(?<=.)[\\/]+$/, "");
			if (!here || !samePath(bare(here), bare(folder))) newTab(folder);
		});
		return () => {
			cancelled = true;
		};
	}, [booted, handleOpenFile, setActiveId, newTab]);

	const handlePathRenamed = useCallback(
		(from: string, to: string) => {
			// The tabs as they are now: an Undo keeps this function from before
			// the move it takes back.
			for (const t of tabsRef.current) {
				if (t.kind !== "editor" && t.kind !== "markdown") continue;
				if (t.path === from) {
					const i = to.lastIndexOf("/");
					updateTab(t.id, { path: to, title: i === -1 ? to : to.slice(i + 1) });
				} else if (t.path.startsWith(`${from}/`)) {
					const suffix = t.path.slice(from.length);
					const newPath = `${to}${suffix}`;
					const i = newPath.lastIndexOf("/");
					updateTab(t.id, {
						path: newPath,
						title: i === -1 ? newPath : newPath.slice(i + 1),
					});
				}
			}
		},
		[updateTab],
	);

	const confirmDeleteClose = useCallback(() => {
		if (pendingDeleteTabs !== null) {
			for (const id of pendingDeleteTabs) disposeTab(id);
			setPendingDeleteTabs(null);
		}
	}, [pendingDeleteTabs, disposeTab]);

	const cancelDeleteClose = useCallback(() => {
		setPendingDeleteTabs(null);
	}, []);

	const handlePathDeleted = useCallback(
		(path: string) => {
			const dirty: number[] = [];
			for (const t of tabs) {
				if (t.kind !== "editor") continue;
				if (t.path !== path && !t.path.startsWith(`${path}/`)) continue;
				if (t.dirty) {
					dirty.push(t.id);
				} else {
					disposeTab(t.id);
				}
			}
			if (dirty.length > 0) setPendingDeleteTabs(dirty);
		},
		[tabs, disposeTab],
	);

	const activeTerminalLeafCwd =
		activeTab?.kind === "terminal"
			? (findLeafCwd(activeTab.paneTree, activeTab.activeLeafId) ??
				activeTab.cwd ??
				null)
			: null;

	const activeFilePath = (() => {
		// Tool panes use internal paths (gear-har://…); those are not files to show.
		if (activeTab?.kind === "editor" || activeTab?.kind === "markdown")
			return /^[a-z][a-z0-9+.-]*:\/\//i.test(activeTab.path) ? null : activeTab.path;
		if (activeTab?.kind === "git-diff") {
			if (/^([A-Za-z]:|\/|\\)/.test(activeTab.path)) return activeTab.path;
			const root = activeTab.repoRoot.replace(/[\\/]+$/, "");
			const rel = activeTab.path.replace(/^[\\/]+/, "");
			return `${root}/${rel}`;
		}
		if (activeTab?.kind === "git-commit-file") {
			const root = activeTab.repoRoot.replace(/[\\/]+$/, "");
			const rel = activeTab.path.replace(/^[\\/]+/, "");
			return `${root}/${rel}`;
		}
		return null;
	})();
	const explorerActiveFilePath =
		activeTab?.kind === "editor" || activeTab?.kind === "markdown"
			? activeTab.path
			: null;
	const workspaceFallbackPath = launchCwdResolved
		? (launchCwd ?? home ?? null)
		: null;
	const sourceControlContextPath = activeRepositoryContextPath({
		activeTab,
		activeTerminalLeafCwd,
		explorerRoot,
		workspaceFallbackPath,
	});
	const hasOpenGitTab = useMemo(
		() =>
			tabs.some(
				(t) =>
					t.kind === "git-diff" ||
					t.kind === "git-history" ||
					t.kind === "git-commit-file",
			),
		[tabs],
	);
	// Stable per-session path so switching tabs / cd-ing in a shell does NOT
	// re-fire git IPC for the badge. The active panel resolves the current
	// context path on its own when the user actually opens git.
	const badgeContextPath = workspaceFallbackPath;

	// "Open in Source Control" on an Explorer folder pins that folder's repo
	// for this space + workspace, so a nested repo or submodule can be inspected
	// without moving the workspace root. Cleared by "Follow active context".
	const workspaceKey = workspaceScopeKey(workspaceEnv);
	const openSourceControlView = useCallback(
		() => cycleSidebarView("source-control"),
		[cycleSidebarView],
	);
	const isContextCurrent = useCallback(
		(spaceId: string, key: string) =>
			activeSpaceIdRef.current === spaceId &&
			workspaceScopeKey(useWorkspaceEnvStore.getState().env) === key,
		[],
	);
	const {
		repositoryTarget,
		openInSourceControl,
		openGitHistory: openGitHistoryForPath,
		followActiveContext,
	} = useRepositoryTargeting({
		spaceId: activeSpaceId,
		workspaceKey,
		isContextCurrent,
		openSourceControl: openSourceControlView,
		openCommitHistoryTab,
	});

	const sourceControlPath = sourceControlRepositoryPath({
		contextPath: sourceControlContextPath,
		badgeContextPath,
		sidebarView,
		hasOpenGitTab,
		target: repositoryTarget,
	});
	const sourceControl = useSourceControl(sourceControlPath, true);
	const repositoryTargetPending = repositoryTargetIsPending({
		target: repositoryTarget,
		loadedContextPath: sourceControl.contextPath,
		loadedRepoRoot: sourceControl.repo?.repoRoot ?? null,
		isLoading: sourceControl.isLoading,
	});

	const toggleSidebarPosition = useCallback(() => {
		void setSidebarPosition(sidebarPosition === "left" ? "right" : "left");
	}, [sidebarPosition]);

	const toggleSourceControl = useCallback(() => {
		cycleSidebarView("source-control");
	}, [cycleSidebarView]);

	const openGitGraphFromContext = useCallback(async () => {
		const known = sourceControl.hasRepo ? sourceControl.repo : null;
		if (known) {
			openCommitHistoryTab({
				repoRoot: known.repoRoot,
				branch: sourceControl.status?.branch ?? null,
			});
			return;
		}
		// Honour a pinned repo so the history tab matches what the panel shows.
		const path = gitGraphRepositoryPath({
			contextPath: sourceControlContextPath,
			sidebarView,
			target: repositoryTarget,
		});
		// Without feedback the menu item looks broken outside a repository.
		const noRepo = () => toast.info("Git Graph needs a Git repository: cd into one first");
		if (!path) return noRepo();
		try {
			const repo = await native.gitResolveRepo(path);
			if (!repo) return noRepo();
			openCommitHistoryTab({ repoRoot: repo.repoRoot, branch: repo.branch });
		} catch {
			noRepo();
		}
	}, [
		openCommitHistoryTab,
		repositoryTarget,
		sidebarView,
		sourceControl.hasRepo,
		sourceControl.repo,
		sourceControl.status?.branch,
		sourceControlContextPath,
	]);

	const openPreviewTab = useCallback(
		(url: string) => {
			const id = newPreviewTab(url);
			// Focus the address bar if the URL is empty so the user can type.
			if (!url) {
				setTimeout(() => previewRefs.current.get(id)?.focusAddressBar(), 0);
			}
			return id;
		},
		[newPreviewTab],
	);

	const openMarkdownPreview = useCallback(
		(path: string) => {
			newMarkdownTab(path);
		},
		[newMarkdownTab],
	);

	/** The next terminal pane, or the other side of a split when there is no next pane. */
	const focusNextPane = useCallback(
		(delta: 1 | -1) => {
			const t = tabsRef.current.find((x) => x.id === activeId);
			if (t?.kind === "terminal" && leafIds(t.paneTree).length > 1)
				focusNextPaneInTab(activeId, delta);
			else focusOtherSide();
		},
		[activeId, focusNextPaneInTab],
	);

	const splitActivePaneInActiveTab = useCallback(
		(dir: "row" | "col") => {
			const t = tabsRef.current.find((x) => x.id === activeId);
			if (!t) return;
			// A terminal divides into more terminals; anything else shares the
			// workspace with another tab.
			if (t.kind === "terminal") splitActivePane(activeId, dir);
			else splitWithRecent(dir);
		},
		[activeId, splitActivePane],
	);

	/** Measure the on-screen rect of every pane in a terminal tab, so a swap
	 * targets the layout the user actually sees rather than the idealised
	 * even-split geometry the tree implies. */
	const livePaneBounds = useCallback((tabId: number): PaneBounds[] => {
		const tab = document.querySelector<HTMLElement>(
			`[data-terminal-tab="${tabId}"]`,
		);
		if (!tab) return [];
		return [...tab.querySelectorAll<HTMLElement>("[data-pane-leaf]")].flatMap(
			(element) => {
				const id = Number(element.dataset.paneLeaf);
				if (!Number.isFinite(id)) return [];
				const { left, right, top, bottom } = element.getBoundingClientRect();
				return [{ id, left, right, top, bottom }];
			},
		);
	}, []);

	const swapActivePane = useCallback(
		(direction: PaneDirection) => {
			const t = tabsRef.current.find((x) => x.id === activeId);
			if (!t || t.kind !== "terminal") return;
			swapActivePaneInDirection(activeId, direction, livePaneBounds(activeId));
		},
		[activeId, livePaneBounds, swapActivePaneInDirection],
	);

	const handleCloseTabOrPane = useCallback(() => {
		const t = tabsRef.current.find((x) => x.id === activeId);
		if (t?.kind === "terminal" && leafIds(t.paneTree).length > 1) {
			closeActivePane(activeId);
			return;
		}
		void handleClose(activeId);
	}, [activeId, closeActivePane, handleClose]);

	const runWorkspaceRoot = explorerRoot ?? launchCwd ?? home ?? null;
	const runConfigs = useRunConfigs(runWorkspaceRoot);
	const requestRunTrust = useRunTrustStore((s) => s.request);

	const onRunUnsupported = useCallback(
		(message: string) =>
			toast.error(message, {
				description: "Add a run command for this file type in Settings.",
			}),
		[],
	);
	const resolveRun = useRunResolver({
		workspaceRoot: runWorkspaceRoot,
		onUnsupported: onRunUnsupported,
		requestTrust: requestRunTrust,
	});
	const runFile = useRunFile({ openRunTerminal, resolveRun });

	/** Run the focused editor tab's file, saving it first so it isn't stale. */
	const runActiveFile = useCallback(
		async (options?: RunFileOptions) => {
			const t = tabsRef.current.find((x) => x.id === activeId);
			if (t?.kind !== "editor" || !t.path) return false;
			await editorRefs.current.get(activeId)?.save();
			await runFile(t.path, options);
			return true;
		},
		[activeId, runFile],
	);

	/** Whether any layer claims a path — drives the explorer's Run item. */
	const canRunPath = useCallback(
		(path: string) => canRun(path, runConfigs.layers),
		[runConfigs.layers],
	);

	/** Name of the config that would run the focused file, or null. */
	const activeEditorPath = useMemo(() => {
		const t = tabs.find((x) => x.id === activeId);
		return t?.kind === "editor" && t.path ? t.path : null;
	}, [tabs, activeId]);
	// Scripts with a #! and no known extension still get a Run button.
	const activeFirstLine = useFirstLine(activeEditorPath, runConfigs.layers);
	const activeRunLabel = useMemo(() => {
		if (!activeEditorPath) return null;
		return (
			resolveRunSpec(activeEditorPath, {
				...runConfigs.layers,
				workspaceRoot: runWorkspaceRoot ?? undefined,
				selectedId: runConfigs.selectedId ?? undefined,
				firstLine: activeFirstLine ?? undefined,
			})?.label ?? null
		);
	}, [activeEditorPath, activeFirstLine, runConfigs.layers, runConfigs.selectedId, runWorkspaceRoot]);

	const selectRunConfig = useCallback(
		(qualified: string | null) => {
			if (!runWorkspaceRoot) return;
			void setRunSelectedConfig(runWorkspaceRoot, qualified);
		},
		[runWorkspaceRoot],
	);

	const shortcutHandlers = useMemo<ShortcutHandlers>(
		() => ({
			"commandPalette.open": () => {
				setPaletteFiles(false);
				setCommandPaletteOpen(true);
			},
			quickOpen: () => {
				setPaletteFiles(true);
				setCommandPaletteOpen(true);
			},
			"tab.new": () => openNewTab(),
			"tab.newPrivate": openNewPrivateTab,
			"tab.newBlocks": () => openBlockTab(),
			"space.overview": () => setSwitcherOpen(true),
			"tab.newPreview": () => openPreviewTab(""),
			"tab.newEditor": () => setNewEditorOpen(true),
			"tab.close": handleCloseTabOrPane,
			"tab.reopenClosed": () => {
				if (!reopenClosedTab()) toast.info("No recently closed tabs");
			},
			"tab.next": () => cycleTab(1),
			"tab.prev": () => cycleTab(-1),
			"tab.selectByIndex": (e) =>
				selectByIndex(parseInt(e.key, 10) - 1, activeSpaceId),
			"pane.splitRight": () => splitActivePaneInActiveTab("row"),
			"pane.splitDown": () => splitActivePaneInActiveTab("col"),
			"pane.close": () => {
				const t = tabsRef.current.find((x) => x.id === activeId);
				if (t?.kind === "terminal" && leafIds(t.paneTree).length > 1) {
					closeActivePane(activeId);
				}
			},
			"pane.focusNext": () => focusNextPane(1),
			"pane.focusPrev": () => focusNextPane(-1),
			"split.toggle": toggleSplit,
			"pane.swapLeft": () => swapActivePane("left"),
			"pane.swapRight": () => swapActivePane("right"),
			"pane.swapUp": () => swapActivePane("up"),
			"pane.swapDown": () => swapActivePane("down"),
			"pane.source": toggleSourceControl,
			"pane.toggleZoom": togglePaneZoom,
			"search.focus": () => searchInlineRef.current?.focus(),
			"ai.toggle": togglePanelAndFocus,
			"ai.toggleMini": () => {
				if (!hasComposer) {
					openSettingsTab("models");
					return;
				}
				toggleMini();
			},
			// Route through the wrapper so keyboard activation dismisses the
			// popup exactly like clicking the button does.
			"ai.askSelection": () => onAskFromSelection(),
			"ai.inlineEdit": () => {
				const ed = getActiveEditor();
				if (ed) openInlineEdit(ed.view, ed.languageId, ed.path);
			},
			"ai.mentionClaudeCode": () => void mentionInClaudeCode(getActiveEditor()),
			"shortcuts.open": () => setShortcutsOpen((v) => !v),
			"settings.open": () => openSettingsTab(),
			"sidebar.toggle": toggleSidebar,
			// While debugging, F5 continues instead of running the file.
			"run.file": () => (isDebugging() ? void startOrContinue() : void runActiveFile()),
			"run.selection": () => void runSelection(),
			"run.togglePanel": () => {
				const dock = useRunDock.getState();
				if (dock.open) dock.hide();
				else dock.show();
			},
			"debug.startOrPause": () => (isDebugging() && !isPaused() ? void debugCommand.pause() : void startOrContinue()),
			"debug.toggleBreakpoint": toggleBreakpointAtCursor,
			"debug.stepOver": () => void debugCommand.next(),
			"debug.stepInto": () => void debugCommand.stepIn(),
			"debug.stepOut": () => void debugCommand.stepOut(),
			"debug.stop": () => void stopDebugging(),
			"explorer.focus": toggleExplorerFocus,
			"search.inFiles": findInFiles,
			"explorer.toggleHidden": () => {
				persistSidebarView("explorer");
				void setShowHidden(!usePreferencesStore.getState().showHidden);
			},
			"view.zoomIn": zoomIn,
			"view.zoomOut": zoomOut,
			"view.zoomReset": zoomReset,
			"editor.undo": () => editorRefs.current.get(activeId)?.undo(),
			"editor.redo": () => editorRefs.current.get(activeId)?.redo(),
			"editor.save": () => {
				void editorRefs.current.get(activeId)?.save();
			},
			"editor.findReplace": () =>
				editorRefs.current.get(activeId)?.openFindReplace(),
			"editor.toggleBlame": () =>
				editorRefs.current.get(activeId)?.toggleBlame(),
			"editor.toggleWordWrap": () => void setWordWrap(!wordWrap),
			"terminal.clear": () => {
				clearFocusedTerminal();
			},
			"terminal.toggleInput": () => {
				window.dispatchEvent(new Event(WORKSPACE_INPUT_TOGGLE_EVENT));
			},
			"blocks.prev": () => jumpToPrompt(-1),
			"blocks.next": () => jumpToPrompt(1),
			"view.zenMode": () => setZenMode((v) => !v),
			"view.rewind": () => useRewindStore.getState().toggle(),
		}),
		[
			activeId,
			cycleTab,
			handleCloseTabOrPane,
			openNewTab,
			openNewPrivateTab,
			openBlockTab,
			openPreviewTab,
			activeSpaceId,
			selectByIndex,
			splitActivePaneInActiveTab,
			swapActivePane,
			focusNextPane,
			toggleSourceControl,
			togglePanelAndFocus,
			toggleMini,
			hasComposer,
			openSettingsTab,
			onAskFromSelection,
			toggleSidebar,
			toggleExplorerFocus,
			zoomIn,
			zoomOut,
			zoomReset,
			wordWrap,
			runActiveFile,
		],
	);

	const shortcutsDisabled = useCallback(
		(id: ShortcutId, e: KeyboardEvent) => {
			// Stepping keys belong to terminal apps (mc, htop…) unless a debug session is paused.
			if (id === "debug.stepOver" || id === "debug.stepInto" || id === "debug.stepOut") return !isPaused();
			if (id === "debug.stop") return !isDebugging();
			if (id === "debug.toggleBreakpoint") return activeTab?.kind !== "editor";
			// In the AI chat, it finds in the conversation.
			if (id === "search.focus" && (e.target as HTMLElement | null)?.closest?.("[data-ai-panel],[data-ai-mini-window]")) return true;
			// Virtual editor tabs (database, HTTP, notebooks…) keep their own Mod+S.
			if (id === "editor.save") return !editorRefs.current.has(activeId);
			if (
				id === "editor.undo" ||
				id === "editor.redo" ||
				id === "editor.findReplace"
			) {
				return activeTab?.kind !== "editor";
			}
			// Mod+Alt+Arrow doubles as terminal/editor word navigation, so the
			// swap bindings only claim the key when there is something to swap.
			const terminalPaneCount =
				activeTab?.kind === "terminal"
					? leafIds(activeTab.paneTree).length
					: null;
			if (shouldDisablePaneSwapShortcut(id, terminalPaneCount)) return true;
			if (id === "ai.askSelection") {
				const target =
					(e.target as HTMLElement | null) ?? document.activeElement;
				const inTerminal = !!(target as HTMLElement | null)?.closest?.(
					".xterm",
				);
				if (!inTerminal) return false;
				const sel = captureActiveSelection();
				return !sel || !sel.trim();
			}
			return false;
		},
		[activeTab],
	);

	useGlobalShortcuts(shortcutHandlers, { isDisabled: shortcutsDisabled });

	const registerTerminalHandle = useCallback(
		(leafId: number, h: TerminalPaneHandle | null) => {
			if (h) terminalRefs.current.set(leafId, h);
			else terminalRefs.current.delete(leafId);
		},
		[],
	);

	const registerEditorHandle = useCallback(
		(id: number, h: EditorPaneHandle | null) => {
			if (h) {
				editorRefs.current.set(id, h);
				// A `gear <file> --line N` that opened this tab parked its jump
				// here because the pane had not mounted yet.
				const pending = pendingEditorNavigation.current.get(id);
				if (pending != null) {
					pendingEditorNavigation.current.delete(id);
					if (pending.line === undefined) h.focus();
					else h.gotoLine(pending.line, { focus: pending.focus, column: pending.column });
				}
			} else {
				editorRefs.current.delete(id);
			}
			if (id === activeId) setActiveEditorHandle(h);
		},
		[activeId],
	);

	// `gear <file>` from a pane: open in that pane's space, and only steal
	// window focus when the caller asked for it.
	const pendingEditorNavigation = useRef<
		Map<number, { line?: number; column?: number; focus: boolean }>
	>(new Map());

	const openControlFile = useCallback(
		({
			path,
			line,
			column,
			focus,
			spaceId,
		}: {
			path: string;
			line?: number;
			column?: number;
			focus: boolean;
			spaceId: string;
		}) => {
			if (focus && useSpaces.getState().activeId !== spaceId) {
				useSpaces.getState().setActive(spaceId);
			}
			const id = openFileTab(path, true, { spaceId, activate: focus });
			if (id === null) return null;
			const editor = editorRefs.current.get(id);
			if (line !== undefined) {
				if (editor) editor.gotoLine(line, { focus, column });
				else pendingEditorNavigation.current.set(id, { line, column, focus });
			} else if (focus) {
				if (editor) editor.focus();
				else pendingEditorNavigation.current.set(id, { focus: true });
			}
			return id;
		},
		[openFileTab],
	);

	useControlBridge({
		ready: launchCwdResolved,
		tabsRef,
		activeTabIdRef: activeIdRef,
		activeSpaceIdRef,
		onOpen: openControlFile,
	});

	const registerPreviewHandle = useCallback(
		(id: number, h: PreviewPaneHandle | null) => {
			if (h) previewRefs.current.set(id, h);
			else previewRefs.current.delete(id);
		},
		[],
	);

	const handlePreviewUrl = useCallback(
		(id: number, url: string) => updateTab(id, { url }),
		[updateTab],
	);
	const handlePreviewTitle = useCallback(
		(id: number, title: string) => updateTab(id, { title }),
		[updateTab],
	);

	const handleTerminalCwd = useCallback(
		(leafId: number, cwd: string) => {
			setLeafCwd(leafId, cwd);
			native.workspaceAuthorize(cwd).catch(() => {});
		},
		[setLeafCwd],
	);

	const handleFocusLeaf = useCallback(
		(tabId: number, leafId: number) => focusPane(tabId, leafId),
		[focusPane],
	);

	const onActivateAgent = useCallback(
		(tabId: number, leafId: number) => {
			setActiveId(tabId);
			focusPane(tabId, leafId);
		},
		[setActiveId, focusPane],
	);

	const onActivateLocalAgent = useCallback(() => {
		openPanel();
		focusInput(null);
	}, [openPanel, focusInput]);

	const handleLeafExit = useCallback(
		(leafId: number, _code: number) => {
			const all = tabsRef.current;
			const tab = all.find(
				(t) => t.kind === "terminal" && hasLeaf(t.paneTree, leafId),
			);
			if (!tab || tab.kind !== "terminal") return;
			const isLast =
				leafIds(tab.paneTree).length === 1 &&
				all.filter((t) => t.kind === "terminal").length === 1;
			if (isLast) {
				void respawnSession(leafId, tab.cwd);
			} else {
				closePaneByLeaf(leafId);
			}
		},
		[closePaneByLeaf],
	);

	const handleEditorDirty = useCallback(
		(id: number, dirty: boolean) => updateTab(id, { dirty }),
		[updateTab],
	);

	const handleRenameTab = useCallback(
		(id: number, title: string) => updateTab(id, { customTitle: title.trim() }),
		[updateTab],
	);

	const searchTarget = useMemo<SearchTarget>(() => {
		if (isTerminalTab && activeLeafId !== null && activeSearchAddon)
			return {
				kind: "terminal",
				addon: activeSearchAddon,
				focus: () => terminalRefs.current.get(activeLeafId)?.focus(),
			};
		if (isEditorTab && activeEditorHandle)
			return {
				kind: "editor",
				handle: activeEditorHandle,
				focus: () => activeEditorHandle.focus(),
			};
		if (isGitHistoryTab && gitHistoryHandle)
			return {
				kind: "git-history",
				handle: gitHistoryHandle,
				focus: () => {},
			};
		return null;
	}, [
		isTerminalTab,
		isEditorTab,
		isGitHistoryTab,
		activeLeafId,
		activeSearchAddon,
		activeEditorHandle,
		gitHistoryHandle,
	]);

	// Extensions: boot the enabled ones once, and feed editor events to them.
	useEffect(() => {
		const off = installEditorHooks();
		const offRemote = installRemoteSaveHook();
		const offK8s = installK8sSaveHook();
		void bootExtensions();
		return () => {
			off();
			offRemote();
			offK8s();
		};
	}, []);
	const extInstalled = useExtStore((s) => s.installed);
	const extEnabled = useExtStore((s) => s.enabled);
	const extActions = useMemo(() => extensionCommandActions(allCommands(extInstalled, extEnabled)), [extInstalled, extEnabled]);

	const commandPaletteActions = useMemo(
		() =>
			createCommandPaletteActions({
				tabs,
				activeId,
				searchTarget,
				explorerRoot,
				home,
				openNewTab,
				openNewPrivate: openNewPrivateTab,
				openNewEditor: () => setNewEditorOpen(true),
				openNewPreview: () => openPreviewTab(""),
				closeActiveTabOrPane: handleCloseTabOrPane,
				nextTab: () => cycleTab(1),
				previousTab: () => cycleTab(-1),
				splitPaneRight: () => splitActivePaneInActiveTab("row"),
				splitPaneDown: () => splitActivePaneInActiveTab("col"),
				focusNextPane: () => focusNextPane(1),
				focusPreviousPane: () => focusNextPane(-1),
				focusSearch: () => searchInlineRef.current?.focus(),
				focusExplorerSearch: () => explorerRef.current?.focusSearch(),
				findInFiles,
				toggleSidebar,
				toggleAi: togglePanelAndFocus,
				askAiSelection: askFromSelection,
				openSettings: () => openSettingsTab(),
				openShortcuts: () => setShortcutsOpen(true),
				runActiveFile: () => void runActiveFile(),
				runLabel: activeRunLabel,
				toggleBlame: () => editorRefs.current.get(activeId)?.toggleBlame(),
				canBlame: activeTab?.kind === "editor",
			}),
		[
			runActiveFile,
			activeRunLabel,
			tabs,
			activeId,
			searchTarget,
			explorerRoot,
			home,
			openNewTab,
			openNewPrivateTab,
			openPreviewTab,
			handleCloseTabOrPane,
			cycleTab,
			splitActivePaneInActiveTab,
			focusNextPane,
			toggleSidebar,
			togglePanelAndFocus,
			askFromSelection,
			openSettingsTab,
		],
	);

	const activeCwd = activeTerminalLeafCwd;

	// Late-bound App capabilities for feature modules (see appBridge.ts). Reads
	// go through refs so the registration never goes stale between renders.
	const bridgeDeps = useRef({
		handleOpenFile,
		openFileTab,
		openControlFile,
		newTab,
		openPreviewTab,
		setActiveId,
		updateTab,
		reopenClosedTab,
		openCommitFileDiffTab,
		openTerminalLayout,
		breakPaneToTab,
		joinTabInto,
		splitActivePane,
		runActiveFile,
		resolveRun,
		explorerRoot,
		launchCwd,
		home,
		activeSpaceId,
	});
	bridgeDeps.current = {
		handleOpenFile,
		openFileTab,
		openControlFile,
		newTab,
		openPreviewTab,
		setActiveId,
		updateTab,
		reopenClosedTab,
		openCommitFileDiffTab,
		openTerminalLayout,
		breakPaneToTab,
		joinTabInto,
		splitActivePane,
		runActiveFile,
		resolveRun,
		explorerRoot,
		launchCwd,
		home,
		activeSpaceId,
	};
	useEffect(() => installTerminalFeatures(), []);
	useEffect(() => {
		useLastCommandStore.getState().setActiveLeaf(isTerminalTab ? activeLeafId : null);
	}, [isTerminalTab, activeLeafId]);
	useEffect(() => noteTabActivated(activeId), [activeId]);

	useEffect(() => {
		const d = () => bridgeDeps.current;
		const workspaceRoot = () =>
			d().explorerRoot ?? d().launchCwd ?? d().home ?? null;
		const activeTerminalLeaf = () => {
			const t = tabsRef.current.find((x) => x.id === activeIdRef.current);
			return t?.kind === "terminal" ? t.activeLeafId : null;
		};
		return registerAppBridge({
			showFile: (path, line) => {
				const id = d().openFileTab(path, false);
				if (id === null) return;
				const editor = editorRefs.current.get(id);
				if (editor) editor.gotoLine(line, { focus: false });
				else pendingEditorNavigation.current.set(id, { line, focus: false });
			},
			openFile: (path, line, column) => {
				if (line === undefined) {
					d().handleOpenFile(path, true);
					return;
				}
				d().openControlFile({
					path,
					line,
					column,
					focus: true,
					spaceId: d().activeSpaceId,
				});
			},
			openTerminal: (options = {}) => {
				const tabId = d().newTab(options.cwd ?? workspaceRoot() ?? undefined);
				const command = options.command;
				if (!command) return;
				// The tab lands in state on the next render; poll briefly for it.
				let tries = 0;
				const tick = () => {
					const tab = tabsRef.current.find((x) => x.id === tabId);
					if (tab?.kind !== "terminal") {
						if (tries++ < 40) setTimeout(tick, 25);
						return;
					}
					const leaf = tab.activeLeafId;
					void whenSessionReady(leaf).then(() => submitToLeaf(leaf, command));
				};
				tick();
			},
			openPreview: (url) => {
				d().openPreviewTab(url);
			},
			activeTerminalLeaf,
			workspaceRoot,
			activeCwd: () => {
				const t = tabsRef.current.find((x) => x.id === activeIdRef.current);
				if (t?.kind === "terminal") {
					return (
						findLeafCwd(t.paneTree, t.activeLeafId) ?? t.cwd ?? workspaceRoot()
					);
				}
				return workspaceRoot();
			},
			tabs: () => tabsRef.current,
			activeTabId: () => activeIdRef.current,
			activateTab: (id) => d().setActiveId(id),
			openTab: (path, raw) =>
				raw ? d().openFileTab(path, true) : d().handleOpenFile(path, true),
			focusActiveTab: () => {
				// After the switch has been drawn.
				requestAnimationFrame(() => {
					const id = activeIdRef.current;
					const t = tabsRef.current.find((x) => x.id === id);
					if (t?.kind === "terminal") terminalRefs.current.get(t.activeLeafId)?.focus();
					else if (t?.kind === "editor") editorRefs.current.get(id)?.focus();
					else if (t?.kind === "preview") previewRefs.current.get(id)?.focusAddressBar();
				});
			},
			renameTab: (id, title) => d().updateTab(id, { customTitle: title.trim() }),
			reopenClosedTab: (index) => d().reopenClosedTab(index),
			openCommitFileDiff: (input) => d().openCommitFileDiffTab(input),
			openTerminalLayout: (template, title) => d().openTerminalLayout(template, title).leaves,
			setPaneTree: (id, tree) => d().updateTab(id, { paneTree: tree }),
			breakPaneToTab: (leafId) => d().breakPaneToTab(leafId),
			joinTabInto: (srcId, dstId, dir) => d().joinTabInto(srcId, dstId, dir),
			runActiveFile: (options) => d().runActiveFile(options),
			resolveRun: (path) => d().resolveRun(path),
			saveActiveEditor: async () => {
				await editorRefs.current.get(activeIdRef.current)?.save();
			},
			reloadPreviews: (prefix) => {
				let n = 0;
				for (const t of tabsRef.current) {
					if (t.kind !== "preview" || !t.url?.startsWith(prefix)) continue;
					previewRefs.current.get(t.id)?.reload();
					n++;
				}
				return n;
			},
			splitAndRun: (dir, command) => {
				const tab = tabsRef.current.find((x) => x.id === activeIdRef.current);
				if (tab?.kind !== "terminal") return false;
				const before = new Set(leafIds(tab.paneTree));
				d().splitActivePane(tab.id, dir);
				if (!command) return true;
				let tries = 0;
				const tick = () => {
					const t = tabsRef.current.find((x) => x.id === tab.id);
					const fresh = t?.kind === "terminal" ? leafIds(t.paneTree).find((l) => !before.has(l)) : undefined;
					if (fresh === undefined) {
						if (tries++ < 40) setTimeout(tick, 25);
						return;
					}
					void whenSessionReady(fresh).then(() => submitToLeaf(fresh, command));
				};
				tick();
				return true;
			},
		});
	}, []);

	useEffect(() => {
		const findCwd = () => {
			const active = tabs.find((x) => x.id === activeId);
			if (active?.kind === "terminal") {
				return (
					findLeafCwd(active.paneTree, active.activeLeafId) ??
					active.cwd ??
					null
				);
			}
			for (let i = tabs.length - 1; i >= 0; i--) {
				const t = tabs[i];
				// A background private tab's location stays out of AI context.
				if (t.kind !== "terminal" || t.private) continue;
				const cwd = findLeafCwd(t.paneTree, t.activeLeafId) ?? t.cwd;
				if (cwd) return cwd;
			}
			return explorerRoot ?? launchCwd ?? home ?? null;
		};

		setLive({
			getCwd: findCwd,
			getTerminalContext: () => {
				const t = tabs.find((x) => x.id === activeId);
				if (t?.kind !== "terminal") return null;
				if (t.private) return null;
				const buf = terminalRefs.current.get(t.activeLeafId)?.getBuffer(300);
				return buf ? redactSensitive(buf) : null;
			},
			isActiveTerminalPrivate: () => {
				const t = tabs.find((x) => x.id === activeId);
				return t?.kind === "terminal" && t.private === true;
			},
			injectIntoActivePty: (text) => {
				const t = tabs.find((x) => x.id === activeId);
				if (t?.kind !== "terminal") return false;
				const term = terminalRefs.current.get(t.activeLeafId);
				if (!term) return false;
				term.write(text);
				term.focus();
				return true;
			},
			getWorkspaceRoot: () => explorerRoot ?? launchCwd ?? home ?? null,
			getActiveFile: () => {
				const t = tabs.find((x) => x.id === activeId);
				return t?.kind === "editor" ? t.path : null;
			},
			openPreview: (url: string) => {
				openPreviewTab(url);
				return true;
			},
			spawnManagedAgent: (prompt: string, sessionId: string) => {
				const trimmed = prompt.trim();
				if (!trimmed) return null;
				const oneLine = trimmed.replace(/\s*\r?\n\s*/g, " ");
				const cwd = findCwd();
				const short =
					oneLine.length > 32 ? `${oneLine.slice(0, 32)}…` : oneLine;
				const { tabId, leafId } = newAgentTab(
					cwd ?? undefined,
					`claude · ${short}`,
				);
				useManagedAgentsStore
					.getState()
					.register({ leafId, tabId, sessionId, task: oneLine, cwd });
				// Installs Claude hooks always, plus Codex/Gemini hooks when the
				// user actually has those CLIs (their config dir exists).
				const hooksReady = invoke("agent_enable_present_hooks").catch(
					() => {},
				);
				void (async () => {
					await Promise.all([whenSessionReady(leafId), hooksReady]);
					if (!writeToSession(leafId, "claude\r")) {
						useManagedAgentsStore.getState().remove(leafId);
						return;
					}
					const readBuf = () => {
						const term = terminalRefs.current.get(leafId);
						return term ? term.getBuffer(120) : null;
					};
					const result = await waitForClaudeTuiReady(readBuf);
					if (result !== "ready") {
						if (result === "timeout") {
							console.warn(
								"[gear] Claude TUI did not appear in time; aborting prompt send",
							);
						}
						useManagedAgentsStore.getState().remove(leafId);
						return;
					}
					if (!writeToSession(leafId, `\x1b[200~${trimmed}\x1b[201~`)) {
						useManagedAgentsStore.getState().remove(leafId);
						return;
					}
					setTimeout(() => writeToSession(leafId, "\r"), 120);
					useManagedAgentsStore.getState().setPhase(leafId, "working");
				})();
				return { tabId, leafId };
			},
			readLeafBuffer: (leafId) => {
				return terminalRefs.current.get(leafId)?.getBuffer(500) ?? null;
			},
		});
	}, [
		setLive,
		activeId,
		tabs,
		explorerRoot,
		launchCwd,
		home,
		openPreviewTab,
		newAgentTab,
	]);

	const workspaceSurface = (
		<div className="flex h-full min-h-0 flex-col">
		<div className="relative min-h-0 flex-1">
			{/* Each kind fills the workspace; TabSlot decides where a tab goes. */}
			<div className="pointer-events-none absolute inset-0">
				<ErrorBoundary label="Terminal" compact>
					<TerminalStack
						tabs={mainTabs}
						activeId={activeId}
						split={split}
						slotClassName="px-3 pt-2 pb-2"
						registerHandle={registerTerminalHandle}
						onSearchReady={handleSearchReady}
						onCwd={handleTerminalCwd}
						onExit={handleLeafExit}
						onFocusLeaf={handleFocusLeaf}
						onRenameLeaf={(_tabId, leafId, name) => setLeafName(leafId, name)}
						onCloseLeaf={(_tabId, leafId) => closePaneByLeaf(leafId)}
					/>
				</ErrorBoundary>
			</div>
			<div className="pointer-events-none absolute inset-0">
				<ErrorBoundary label="Editor" compact>
					<EditorStack
						tabs={tabs}
						activeId={activeId}
						split={split}
						registerHandle={registerEditorHandle}
						onDirtyChange={handleEditorDirty}
						onCloseTab={disposeTab}
					/>
				</ErrorBoundary>
			</div>
			<div className="pointer-events-none absolute inset-0">
				<PreviewStack
					tabs={tabs}
					activeId={activeId}
					split={split}
					registerHandle={registerPreviewHandle}
					onUrlChange={handlePreviewUrl}
					onTitleChange={handlePreviewTitle}
				/>
			</div>
			<div className="pointer-events-none absolute inset-0">
				<MarkdownStack
					tabs={tabs}
					activeId={activeId}
					split={split}
					onEditRaw={(path) => openFileTab(path, true)}
				/>
			</div>
			<AiDiffStack
				tabs={tabs}
				activeId={activeId}
				split={split}
				onAccept={(id) => respondToApproval(id, true)}
				onReject={(id) => respondToApproval(id, false)}
			/>
			<GitDiffStack tabs={tabs} activeId={activeId} split={split} />
			<GitHistoryStack
				tabs={tabs}
				activeId={activeId}
				split={split}
				onOpenCommitFile={openCommitFileDiffTab}
				onSearchHandle={setGitHistoryHandle}
			/>
			{settingsTab && (
				<TabSlot id={settingsTab.id} activeId={activeId} split={split}>
					<SettingsPane
						section={settingsTab.section}
						onSectionChange={(s) => updateTab(settingsTab.id, { section: s })}
					/>
				</TabSlot>
			)}
			{split && <SplitChrome tabs={tabs} activeId={activeId} split={split} spaceId={activeSpaceId} />}
			<SplitDropZone split={split} />
		</div>
		<ErrorBoundary label="Run" compact>
			<RunDock
				tabs={tabs}
				spaceId={activeSpaceId}
				registerHandle={registerTerminalHandle}
				onSearchReady={handleSearchReady}
				onCwd={handleTerminalCwd}
				onExit={handleLeafExit}
				onFocusLeaf={handleFocusLeaf}
				onRerun={(file, options) => void runFile(file, options)}
				onKill={(id) => void handleClose(id)}
			/>
		</ErrorBoundary>
		</div>
	);

	const spaceSwitcher = (
		<SpaceSwitcher
			open={switcherOpen}
			onOpenChange={setSwitcherOpen}
			tabs={tabs}
			onNewSpace={handleNewSpace}
			onDeleteSpace={handleDeleteSpace}
			onNewTabInSpace={handleNewTabInSpace}
			onJumpTab={handleJumpTab}
			onCloseTab={handleClose}
			onMoveTabToSpace={handleMoveTabToSpace}
			onReorderTab={(tabId, targetTabId) => handleReorderTabAcrossSpaces(tabId, targetTabId)}
			onReorderSpaces={(ids) => useSpaces.getState().reorder(ids)}
		/>
	);

	// The activity rail sits on the window's outer edge, beside the sidebar.
	const activityRail = (
		<SidebarRail
			activeView={sidebarView}
			sidebarOpen={sidebarOpen}
			onSelectView={cycleSidebarView}
			changedCount={sourceControl.changedCount}
			debugBadge={debugPaused}
			aiActive={panelOpen}
			onToggleAi={togglePanelAndFocus}
			onToggleRewind={() => useRewindStore.getState().toggle()}
			onOpenSettings={() => openSettingsTab()}
			sidebarPosition={sidebarPosition}
			onToggleSidebarPosition={toggleSidebarPosition}
			onHideSidebar={toggleSidebar}
		/>
	);

	const shell = (
		<ThemeProvider>
			<TooltipProvider>
				<div className="gear-frame relative flex h-screen flex-col overflow-hidden bg-background text-foreground">
					{!zenMode && (
						<div
							data-tauri-drag-region
							className="h-[2px] w-full shrink-0 bg-gradient-to-r from-primary/30 via-primary to-primary/30"
						/>
					)}
					{!zenMode && (
						<Header
							tabs={spaceTabs}
							activeId={activeId}
							onSelect={setActiveId}
							onNew={openNewTab}
							onNewPrivate={openNewPrivateTab}
							onNewBlocks={openBlockTab}
							onNewPreview={() => openPreviewTab("")}
							onNewEditor={() => setNewEditorOpen(true)}
							onNewGitGraph={openGitGraphFromContext}
							onLaunchAgents={launchAgentGroup}
							onClose={handleClose}
							onPin={pinTab}
							onRename={handleRenameTab}
							onReorder={reorderTabs}
							onToggleSidebar={toggleSidebar}
							onSplit={splitActivePaneInActiveTab}
							canSplit={
								activeTerminalTab !== null
									? leafIds(activeTerminalTab.paneTree).length < MAX_PANES_PER_TAB
									: spaceTabs.length > 1
							}
							onClosePane={() => closeActivePane(activeId)}
							canClosePane={
								activeTerminalTab !== null &&
								leafIds(activeTerminalTab.paneTree).length > 1
							}
							onCloseOthers={closeOtherTabs}
							onCloseTabs={closeTabs}
							onRun={() => void runActiveFile()}
							runLabel={activeRunLabel}
							split={split}
							onActivateAgent={onActivateAgent}
							onActivateLocalAgent={onActivateLocalAgent}
							onOpenPalette={() => {
								setPaletteFiles(false);
								setCommandPaletteOpen(true);
							}}
						/>
					)}

					<main className="gear-frame-clear zoom-content flex flex-row min-h-0 flex-1 relative bg-background">
						{!zenMode && sidebarPosition === "left" && activityRail}
						<ResizablePanelGroup
							orientation="horizontal"
							className="min-h-0 min-w-0 flex-1"
							onLayoutChanged={(_, { isUserInteraction }) => {
								const width = sidebarRef.current?.getSize().inPixels ?? 0;
								persistSidebarWidth(width, isUserInteraction);
							}}
						>
							{!zenMode && sidebarPosition === "left" && (
								<>
									<ResizablePanel
										id="sidebar"
										panelRef={sidebarRef}
										defaultSize={
											initialSidebarCollapsed
												? "0px"
												: `${sidebarWidthRef.current}px`
										}
										minSize={`${SIDEBAR_MIN_WIDTH}px`}
										maxSize={`${SIDEBAR_MAX_WIDTH}px`}
										collapsible
										collapsedSize={0}
										onResize={onSidebarResize}
									>
										<div className="flex h-full min-h-0 flex-col p-2 pr-1">
											<div className="min-h-0 flex-1 rounded-xl border border-border/40 bg-card/60 backdrop-blur-md shadow-sm overflow-hidden flex flex-col">
												<ErrorBoundary compact label="Sidebar">
													{sidebarView === "explorer" ? (
														<FileExplorer
															ref={explorerRef}
															rootPath={explorerRoot}
															activeFilePath={explorerActiveFilePath}
															onOpenFile={handleOpenFile}
															onPathRenamed={handlePathRenamed}
															onPathDeleted={handlePathDeleted}
															onRevealInTerminal={cdInNewTab}
															onOpenInSourceControl={openInSourceControl}
															onOpenGitHistory={openGitHistoryForPath}
															onAttachToAgent={handleAttachFileToAgent}
															onOpenMarkdownPreview={openMarkdownPreview}
																		onRunFile={(p) => void runFile(p)}
																		canRunPath={canRunPath}
														/>
													) : sidebarView === "search" ? (
														<SearchPanel ref={searchPanelRef} rootPath={explorerRoot} />
													) : sidebarView === "debug" ? (
														<DebugPanel />
													) : sidebarView === "tests" ? (
														<TestPanel />
													) : sidebarView === "problems" ? (
														<ProblemsPanel />
													) : sidebarView === "k8s" ? (
														<K8sPanel />
													) : sidebarView === "remote" ? (
														<RemotePanel />
													) : sidebarView === "extensions" ? (
														<ExtensionsPanel />
													) : sidebarView === "containers" ? (
														<ContainersPanel />
													) : sidebarView === "database" ? (
														<DatabasePanel />
													) : (
														<SourceControlPanel
															open
															sourceControl={sourceControl}
															onOpenDiff={openGitDiffTab}
															onOpenGitGraph={openGitGraphFromContext}
															onOpenFile={handleOpenFile}
															repositoryPinned={repositoryTarget.mode === "fixed"}
															onFollowActiveContext={followActiveContext}
															repositoryPending={repositoryTargetPending}
														/>
													)}
												</ErrorBoundary>
											</div>
										</div>
									</ResizablePanel>
									<ResizableHandle withHandle className="bg-transparent w-2" />
								</>
							)}
							<ResizablePanel id="workspace" defaultSize="78%" minSize="30%">
								<div className="flex h-full min-h-0 flex-col p-2 pl-1 pr-1">
									<div className="gear-pane-solid relative min-h-0 flex-1 rounded-xl border border-border/40 bg-background/90 backdrop-blur shadow-sm overflow-hidden">
										{workspaceSurface}
											{/* Find (Ctrl/Cmd+F) floats over the pane it searches, as in most editors. */}
											<div className="absolute top-2 right-3 z-30">
												<SearchInline ref={searchInlineRef} target={searchTarget} overlay />
											</div>
									</div>
									{isBlockTab && blockLeafId != null ? (
										<WorkspaceInputBar
											leafId={blockLeafId}
											cwd={
												activeTab?.kind === "terminal"
													? (activeTab.cwd ?? null)
													: null
											}
											hasComposer={hasComposer}
											onConnect={() => openSettingsTab("models")}
											shellPath={
												activeTab?.kind === "terminal"
													? (activeTab.shellPath ?? null)
													: null
											}
										/>
									) : keysLoaded ? (
										<motion.div
											data-ai-input-bar
											initial={false}
											animate={{
												height: panelOpen && !miniOpen ? "auto" : 0,
												opacity: panelOpen && !miniOpen ? 1 : 0,
											}}
											transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
											className="overflow-hidden"
											aria-hidden={!panelOpen || miniOpen}
										>
											{hasComposer ? (
												<AiInputBar />
											) : (
												<AiInputBarConnect
													onAdd={() => openSettingsTab("models")}
												/>
											)}
										</motion.div>
									) : null}
									{miniOpen && aiDock === "bottom" && (
										<div className="h-[42%] min-h-56 shrink-0 pt-2">
											<AiMiniWindow docked="bottom" />
										</div>
									)}
									{/* Rewind docks under the workspace: it takes room from it instead of covering the code. */}
									<RewindPanel />
								</div>
							</ResizablePanel>
							{miniOpen && aiDock === "right" && (
								<>
									<ResizableHandle withHandle className="bg-transparent w-2" />
									<ResizablePanel id="ai" defaultSize="380px" minSize="300px" maxSize="60%">
										<div className="h-full py-2 pr-1">
											<AiMiniWindow docked="right" />
										</div>
									</ResizablePanel>
								</>
							)}
							{!zenMode && sidebarPosition === "right" && (
								<>
									<ResizableHandle withHandle className="bg-transparent w-2" />
									<ResizablePanel
										id="sidebar"
										panelRef={sidebarRef}
										defaultSize={
											initialSidebarCollapsed
												? "0px"
												: `${sidebarWidthRef.current}px`
										}
										minSize={`${SIDEBAR_MIN_WIDTH}px`}
										maxSize={`${SIDEBAR_MAX_WIDTH}px`}
										collapsible
										collapsedSize={0}
										onResize={onSidebarResize}
									>
										<div className="flex h-full min-h-0 flex-col p-2 pl-1">
											<div className="min-h-0 flex-1 rounded-xl border border-border/40 bg-card/60 backdrop-blur-md shadow-sm overflow-hidden flex flex-col">
												<ErrorBoundary compact label="Sidebar">
													{sidebarView === "explorer" ? (
														<FileExplorer
															ref={explorerRef}
															rootPath={explorerRoot}
															activeFilePath={explorerActiveFilePath}
															onOpenFile={handleOpenFile}
															onPathRenamed={handlePathRenamed}
															onPathDeleted={handlePathDeleted}
															onRevealInTerminal={cdInNewTab}
															onOpenInSourceControl={openInSourceControl}
															onOpenGitHistory={openGitHistoryForPath}
															onAttachToAgent={handleAttachFileToAgent}
															onOpenMarkdownPreview={openMarkdownPreview}
																		onRunFile={(p) => void runFile(p)}
																		canRunPath={canRunPath}
														/>
													) : sidebarView === "search" ? (
														<SearchPanel ref={searchPanelRef} rootPath={explorerRoot} />
													) : sidebarView === "debug" ? (
														<DebugPanel />
													) : sidebarView === "tests" ? (
														<TestPanel />
													) : sidebarView === "problems" ? (
														<ProblemsPanel />
													) : sidebarView === "k8s" ? (
														<K8sPanel />
													) : sidebarView === "remote" ? (
														<RemotePanel />
													) : sidebarView === "extensions" ? (
														<ExtensionsPanel />
													) : sidebarView === "containers" ? (
														<ContainersPanel />
													) : sidebarView === "database" ? (
														<DatabasePanel />
													) : (
														<SourceControlPanel
															open
															sourceControl={sourceControl}
															onOpenDiff={openGitDiffTab}
															onOpenGitGraph={openGitGraphFromContext}
															onOpenFile={handleOpenFile}
															repositoryPinned={repositoryTarget.mode === "fixed"}
															onFollowActiveContext={followActiveContext}
															repositoryPending={repositoryTargetPending}
														/>
													)}
												</ErrorBoundary>
											</div>
										</div>
									</ResizablePanel>
								</>
							)}
						</ResizablePanelGroup>
						{!zenMode && sidebarPosition === "right" && activityRail}
					</main>

					{!zenMode && (
						<StatusBar
							leading={spaceSwitcher}
							cwd={activeCwd}
							filePath={activeFilePath}
							home={home}
							onCd={sendCd}
							onWorkspaceChange={switchWorkspace}
							onOpenMini={openMini}
							hasComposer={hasComposer}
							onConnectProvider={() => openSettingsTab("models")}
							privateActive={
								activeTab?.kind === "terminal" && activeTab.private === true
							}
							editorLanguage={
								activeTab?.kind === "editor"
									? (activeTab.languageOverride ??
										activeTab.path.split(".").pop()?.toLowerCase() ??
										"txt")
									: null
							}
							editorLanguageIsOverride={
								activeTab?.kind === "editor" && !!activeTab.languageOverride
							}
							onSetEditorLanguage={(ext) => setTabLanguage(activeId, ext)}
							runConfigs={runWorkspaceRoot ? runConfigs.available : undefined}
							runSelectedId={runConfigs.selectedId}
							onSelectRunConfig={runWorkspaceRoot ? selectRunConfig : undefined}
							runNeedsTrust={runConfigs.needsTrust}
						/>
					)}

					<RunTrustDialog />
					<PasteConfirmDialog />
					<AskpassDialog />

					<AlertDialog
						open={pendingAppClose !== null}
						onOpenChange={(open) => !open && cancelAppClose()}
					>
						<AlertDialogContent>
							<AlertDialogHeader>
								<AlertDialogTitle>Quit Gear?</AlertDialogTitle>
								<AlertDialogDescription>
									{pendingAppClose ? appCloseMessage(pendingAppClose) : ""}
								</AlertDialogDescription>
							</AlertDialogHeader>
							<AlertDialogFooter>
								<AlertDialogCancel onClick={cancelAppClose}>
									Cancel
								</AlertDialogCancel>
								<AlertDialogAction onClick={confirmAppClose}>
									Quit
								</AlertDialogAction>
							</AlertDialogFooter>
						</AlertDialogContent>
					</AlertDialog>

					{/* The status bar hosts the space switcher; zen mode hides that bar, so keep the switcher (and its shortcut) here. */}
					{zenMode && spaceSwitcher}

					<CommandPalette
						open={commandPaletteOpen}
						onOpenChange={setCommandPaletteOpen}
						actions={extActions.length ? [...commandPaletteActions, ...extActions] : commandPaletteActions}
						workspaceRoot={explorerRoot}
						onOpenFile={handleOpenFile}
						filesMode={paletteFiles}
						onPrefixMode={(mode) => {
							if (mode === "line") {
								void goToLinePrompt();
								return;
							}
							const active = getActiveEditor();
							if (!active) {
								toast.error("Open a file in the editor first");
								return;
							}
							void goToSymbolCmd(active.view, active.languageId);
						}}
					/>
					<QuickPickHost />
					<WrappedHost />
					<CompareDialog />
					<InlineEditOverlay />
					<MergeEditorDialog />
					<RebaseEditorDialog />

					<WindowVibrancyBridge />
					<GlobalHotkeyBridge />

					<AgentNotificationsBridge
						tabs={tabs}
						activeId={activeId}
						onActivate={onActivateAgent}
					/>
					<Toaster position="bottom-right" />

					<IdeLinkBridge root={explorerRoot ?? null} />
					{hasComposer ? (
						<>
							<AgentRunBridge
								openAiDiffTab={openAiDiffTab}
								closeAiDiffTab={closeAiDiffTab}
							/>
							<LocalAgentNotificationsBridge />
							<AcpNotificationsBridge />
						</>
					) : null}

					<AnimatePresence>

						{askPopup ? (
							<SelectionAskAi
								key="ask-ai-popup"
								x={askPopup.x}
								y={askPopup.y}
								onAsk={onAskFromSelection}
								onDismiss={() => setAskPopup(null)}
							/>
						) : null}
						{zenMode ? (
							<motion.div
								key="zen-hint"
								initial={{ opacity: 0 }}
								animate={{ opacity: 1 }}
								exit={{ opacity: 0 }}
								transition={{ delay: 1.5, duration: 0.4 }}
								className="pointer-events-none fixed bottom-3 right-3 z-50 rounded-md border border-border/40 bg-background/60 px-2 py-1 text-[10px] text-muted-foreground/60 backdrop-blur"
							>
								Zen Mode — press {zenModeLabel} to exit
							</motion.div>
						) : null}
					</AnimatePresence>

					<ChatLibrary />
					<UsageDialog />
					<ContextDialog />
					<CompareRunsDialog />
					<EditorImportDialog />
					<ShortcutsDialog
						open={shortcutsOpen}
						onOpenChange={setShortcutsOpen}
					/>

					<NewEditorDialog
						open={newEditorOpen}
						onOpenChange={setNewEditorOpen}
						rootPath={explorerRoot ?? home}
						onCreated={(path) => openFileTab(path)}
					/>

					<UpdaterDialog />
					<WhatsNewDialog />

					<AlertDialog
						open={pendingCloseTab !== null}
						onOpenChange={(open) => !open && cancelClose()}
					>
						<AlertDialogContent>
							<AlertDialogHeader>
								<AlertDialogTitle>Unsaved Changes</AlertDialogTitle>
								<AlertDialogDescription>
									{tabs.find((t) => t.id === pendingCloseTab)?.title
										? `"${
												tabs.find((t) => t.id === pendingCloseTab)?.title
											}" has unsaved changes. Close anyway?`
										: "This file has unsaved changes. Close anyway?"}
								</AlertDialogDescription>
							</AlertDialogHeader>
							<AlertDialogFooter>
								<AlertDialogCancel onClick={cancelClose}>
									Cancel
								</AlertDialogCancel>
								<AlertDialogAction onClick={confirmClose}>
									Close Anyway
								</AlertDialogAction>
							</AlertDialogFooter>
						</AlertDialogContent>
					</AlertDialog>

					<AlertDialog
						open={pendingTerminalCloseTab !== null}
						onOpenChange={(open) => !open && setPendingTerminalCloseTab(null)}
					>
						<AlertDialogContent>
							<AlertDialogHeader>
								<AlertDialogTitle>Close Terminal?</AlertDialogTitle>
								<AlertDialogDescription>
									A process is running. Closing this tab will terminate it.
								</AlertDialogDescription>
							</AlertDialogHeader>
							<label className="flex items-center gap-2 text-[12px] text-muted-foreground">
								<input type="checkbox" checked={dontAskRunningClose} onChange={(e) => setDontAskRunningClose(e.target.checked)} />
								Don't ask again (Settings → General)
							</label>
							<AlertDialogFooter>
								<AlertDialogCancel
									onClick={() => setPendingTerminalCloseTab(null)}
								>
									Cancel
								</AlertDialogCancel>
								<AlertDialogAction
									onClick={() => {
										if (pendingTerminalCloseTab !== null)
											disposeTab(pendingTerminalCloseTab);
										setPendingTerminalCloseTab(null);
										if (dontAskRunningClose) void setConfirmCloseRunningTerminal(false);
									}}
								>
									Close Anyway
								</AlertDialogAction>
							</AlertDialogFooter>
						</AlertDialogContent>
					</AlertDialog>

					<AlertDialog
						open={pendingDeleteTabs !== null}
						onOpenChange={(open) => !open && cancelDeleteClose()}
					>
						<AlertDialogContent>
							<AlertDialogHeader>
								<AlertDialogTitle>Unsaved Changes</AlertDialogTitle>
								<AlertDialogDescription>
									{pendingDeleteTabs?.length === 1
										? (() => {
												const title = tabs.find(
													(t) => t.id === pendingDeleteTabs[0],
												)?.title;
												return title
													? `"${title}" has unsaved changes. The file has been deleted. Close anyway?`
													: "This file has unsaved changes. The file has been deleted. Close anyway?";
											})()
										: `${pendingDeleteTabs?.length ?? 0} files have unsaved changes. They have been deleted. Close all anyway?`}
								</AlertDialogDescription>
							</AlertDialogHeader>
							<AlertDialogFooter>
								<AlertDialogCancel onClick={cancelDeleteClose}>
									Cancel
								</AlertDialogCancel>
								<AlertDialogAction onClick={confirmDeleteClose}>
									Close Anyway
								</AlertDialogAction>
							</AlertDialogFooter>
						</AlertDialogContent>
					</AlertDialog>
				</div>
			</TooltipProvider>
		</ThemeProvider>
	);

	return <AiComposerProvider>{shell}</AiComposerProvider>;
}
