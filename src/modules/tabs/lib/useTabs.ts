import { useCallback, useEffect, useRef, useState } from "react";
import { samePath } from "./samePath";
import {
	findLeafCwd,
	hasLeaf,
	leafIds,
	nextLeafId,
	type PaneBounds,
	type PaneDirection,
	type PaneNode,
	removeLeaf,
	type SplitDir,
	setLeafCwd as setLeafCwdInTree,
	setLeafName as setLeafNameInTree,
	siblingLeafOf,
	splitLeaf,
	swapLeafInDirection,
} from "@/modules/terminal/lib/panes";
import { disposeSession } from "@/modules/terminal/lib/useTerminalSession";
import {
	type AgentInstanceCount,
	createAgentPanePlan,
} from "@/modules/agents/lib/launcher";
import { planRunTarget } from "@/modules/run/lib/plan";
import type { RunSpec } from "@/modules/run/lib/types";
import { planCommitHistoryOpen } from "./planCommitHistoryOpen";
import { recordClosedTabs, reidTree, takeClosedTab } from "./closedTabs";
import {
	type GitDiffOpenInput,
	planGitDiffOpen,
} from "./planGitDiffOpen";

// Matches the renderer slot pool size — over this we'd evict an active leaf.
export const MAX_PANES_PER_TAB = 4;

export type TerminalTab = {
	id: number;
	kind: "terminal";
	title: string;
	cwd?: string;
	shellPath?: string;
	paneTree: PaneNode;
	activeLeafId: number;
	/** AI agent cannot read buffer / context of this terminal. */
	private?: boolean;
	/** User-set label that overrides the cwd-derived name. Survives cd. */
	customTitle?: string;
	/** Warp-style command-block mode for this terminal. */
	blocks?: boolean;
	/** Dedicated target for the Run command, reused across runs in this space. */
	run?: boolean;
	/** Restored but not yet activated — excluded from mounting so no PTY spawns. */
	cold?: boolean;
	/** Space this tab belongs to (spaces feature; optional until adopted). */
	spaceId?: string;
};

export type EditorTab = {
	id: number;
	kind: "editor";
	title: string;
	path: string;
	dirty: boolean;
	spaceId?: string;
	cold?: boolean;
	/** Manual language override (file extension, e.g. "ts") set via the picker. */
	languageOverride?: string;
	/**
	 * True while the tab is in the transient "preview" state — opened by a
	 * single-click in the explorer and not yet pinned by the user. A preview tab
	 * is replaced by the next single-click rather than accumulating.
	 */
	preview: boolean;
};

export type PreviewTab = {
	id: number;
	kind: "preview";
	title: string;
	url: string;
	spaceId?: string;
	cold?: boolean;
};

export type MarkdownTab = {
	id: number;
	kind: "markdown";
	title: string;
	path: string;
	spaceId?: string;
	cold?: boolean;
};

export type AiDiffStatus = "pending" | "approved" | "rejected";

export type AiDiffTab = {
	id: number;
	kind: "ai-diff";
	title: string;
	path: string;
	/** "" for newly created files. */
	originalContent: string;
	proposedContent: string;
	/** Tool-call approval id used to resolve the AI SDK approval. */
	approvalId: string;
	status: AiDiffStatus;
	isNewFile: boolean;
};

export type GitDiffTab = {
	id: number;
	kind: "git-diff";
	title: string;
	path: string;
	repoRoot: string;
	mode: "-" | "+";
	originalPath: string | null;
	/** Transient preview slot, same semantics as EditorTab.preview — a
	 * single-click open reuses it, a pin promotes it to a persistent tab. */
	preview: boolean;
};

export type GitHistoryTab = {
	id: number;
	kind: "git-history";
	title: string;
	repoRoot: string;
	spaceId?: string;
	cold?: boolean;
};

export type GitCommitFileDiffTab = {
	id: number;
	kind: "git-commit-file";
	title: string;
	repoRoot: string;
	sha: string;
	shortSha: string;
	subject: string;
	path: string;
	originalPath: string | null;
};

export type SettingsViewTab = {
	id: number;
	kind: "settings";
	title: string;
	section?: string;
	spaceId?: string;
	cold?: boolean;
};

/** Fields every tab carries for the Spaces feature. */
type SpaceMembership = {
	/** Space this tab belongs to. Undefined is treated as the default space. */
	spaceId?: string;
	/** Restored but not yet activated — no PTY/content spawns until first shown. */
	cold?: boolean;
};

export type Tab = (
	| TerminalTab
	| EditorTab
	| PreviewTab
	| MarkdownTab
	| AiDiffTab
	| GitDiffTab
	| GitHistoryTab
	| GitCommitFileDiffTab
	| SettingsViewTab
) &
	SpaceMembership;

/** Fallback space every tab belongs to before the Spaces feature assigns one. */
export const DEFAULT_SPACE_ID = "default";

/** The tab at position `idx` within `spaceId`, or undefined if out of range. */
export function pickTabBySpaceIndex(
	tabs: Tab[],
	idx: number,
	spaceId: string,
): Tab | undefined {
	return tabs.filter((t) => (t.spaceId ?? DEFAULT_SPACE_ID) === spaceId)[idx];
}

export type OpenFileTabOptions = {
	/** Space the tab belongs to. Defaults to the active space. */
	spaceId?: string;
	/** Whether to switch to the tab. Defaults to true. */
	activate?: boolean;
};

export type TabPatch = Partial<{
	title: string;
	cwd: string;
	path: string;
	dirty: boolean;
	url: string;
	section: string;
	shellPath: string;
	spaceId: string;
	/** Empty string resets a terminal tab to its cwd-derived name. */
	customTitle: string;
	/** Terminal tabs: replace the pane layout (must keep the same leaves). */
	paneTree: PaneNode;
}>;

function basename(path: string): string {
	const parts = path.split(/[\\/]/).filter(Boolean);
	return parts.length ? parts[parts.length - 1] : path;
}

function titleFromUrl(url: string): string {
	try {
		const u = new URL(url);
		return u.host || url;
	} catch {
		return url || "preview";
	}
}

export function useTabs() {
	// Starts empty: the spaces boot pass owns the first tab, so a fresh profile
	// gets a terminal rather than an untitled editor nobody asked for.
	const [tabs, renderTabs] = useState<Tab[]>([]);
	const [activeId, setActiveId] = useState(0);
	const nextIdRef = useRef(1);
	/** The tabs as they are now, also between a change and the next render. */
	const tabsRef = useRef(tabs);
	// Applied at once. React may put an updater off to the next render, and then
	// what it finds (the tab to switch to, the sessions to end) comes too late
	// for the code right after it.
	const setTabs = useCallback((next: Tab[] | ((curr: Tab[]) => Tab[])) => {
		tabsRef.current = typeof next === "function" ? next(tabsRef.current) : next;
		renderTabs(tabsRef.current);
	}, []);
	// Space that newly-created tabs are assigned to. Driven by the Spaces feature
	// via setActiveSpaceForNewTabs; defaults to the single default space.
	const activeSpaceIdRef = useRef(DEFAULT_SPACE_ID);

	const setActiveSpaceForNewTabs = useCallback((spaceId: string) => {
		activeSpaceIdRef.current = spaceId;
	}, []);

	/** Hands out ids from the same counter tabs and pane leaves share. */
	const allocId = useCallback(() => nextIdRef.current++, []);

	/** Swaps the whole tab set — used once by the boot restore pass. Ids in
	 *  `next` must come from `allocId` so they never collide with later tabs. */
	const replaceTabs = useCallback((next: Tab[], nextActiveId: number) => {
		let toDispose: number[] = [];
		setTabs((curr) => {
			toDispose = curr.flatMap((t) =>
				t.kind === "terminal" ? leafIds(t.paneTree) : [],
			);
			return next;
		});
		setActiveId(nextActiveId);
		for (const lid of toDispose) disposeSession(lid);
	}, []);

	/** Starts a restored tab that is about to be shown. */
	const wakeTab = useCallback((id: number) => {
		setTabs((curr) =>
			curr.some((t) => t.id === id && t.cold)
				? curr.map((t) => (t.id === id ? { ...t, cold: false } : t))
				: curr,
		);
	}, []);

	// A restored tab stays cold — unmounted, no PTY — until the user first
	// activates it, or it is the second side of a split.
	useEffect(() => {
		wakeTab(activeId);
		// Depends on `tabs` too so a restore that lands on the already-active id
		// still warms. The guard returns the same array when there is nothing to
		// warm, so React bails out rather than looping.
	}, [activeId, tabs]);

	const newTab = useCallback((cwd?: string, shellPath?: string) => {
		const tabId = nextIdRef.current++;
		const leafId = nextIdRef.current++;
		setTabs((t) => [
			...t,
			{
				id: tabId,
				kind: "terminal",
				spaceId: activeSpaceIdRef.current,
				title: "shell",
				cwd,
				shellPath,
				paneTree: { kind: "leaf", id: leafId, cwd },
				activeLeafId: leafId,
			},
		]);
		setActiveId(tabId);
		return tabId;
	}, []);

	const newTabInSpace = useCallback((spaceId: string, cwd?: string) => {
		const tabId = nextIdRef.current++;
		const leafId = nextIdRef.current++;
		setTabs((curr) => [
			...curr,
			{
				id: tabId,
				kind: "terminal",
				spaceId,
				cold: true,
				title: cwd ? basename(cwd) : "shell",
				cwd,
				paneTree: { kind: "leaf", id: leafId, cwd },
				activeLeafId: leafId,
			},
		]);
		return tabId;
	}, []);

	const newBlockTab = useCallback((cwd?: string, shellPath?: string) => {
		const tabId = nextIdRef.current++;
		const leafId = nextIdRef.current++;
		setTabs((t) => [
			...t,
			{
				id: tabId,
				kind: "terminal",
				spaceId: activeSpaceIdRef.current,
				title: "blocks",
				cwd,
				blocks: true,
				shellPath,
				paneTree: { kind: "leaf", id: leafId, cwd },
				activeLeafId: leafId,
			},
		]);
		setActiveId(tabId);
		return tabId;
	}, []);

	const setTabLanguage = useCallback(
		(tabId: number, language: string | undefined) => {
			setTabs((t) =>
				t.map((x) =>
					x.id === tabId && x.kind === "editor"
						? { ...x, languageOverride: language }
						: x,
				),
			);
		},
		[],
	);

	const moveTabToSpace = useCallback((tabId: number, spaceId: string) => {
		setTabs((t) =>
			t.map((x) => (x.id === tabId ? ({ ...x, spaceId } as Tab) : x)),
		);
	}, []);

	// Reassign every tab in one space to another (used when a space is deleted).
	const reassignSpaceTabs = useCallback((from: string, to: string) => {
		setTabs((t) =>
			t.map((x) =>
				(x.spaceId ?? DEFAULT_SPACE_ID) === from
					? ({ ...x, spaceId: to } as Tab)
					: x,
			),
		);
	}, []);

	/**
	 * A terminal tab pre-split into `instances` panes, one per agent instance.
	 * `customTitle` is set so the tab keeps the agent's name instead of being
	 * relabelled from the running process.
	 */
	const newAgentGroupTab = useCallback(
		(cwd: string | undefined, title: string, instances: AgentInstanceCount) => {
			const tabId = nextIdRef.current++;
			const { paneTree, leafIds: agentLeafIds } = createAgentPanePlan(
				instances,
				() => nextIdRef.current++,
				cwd,
			);
			setTabs((t) => [
				...t,
				{
					id: tabId,
					kind: "terminal",
					spaceId: activeSpaceIdRef.current,
					title,
					customTitle: title,
					cwd,
					paneTree,
					activeLeafId: agentLeafIds[0],
				},
			]);
			setActiveId(tabId);
			return { tabId, leafIds: agentLeafIds };
		},
		[],
	);

	const newAgentTab = useCallback(
		(cwd: string | undefined, title: string) => {
			const { tabId, leafIds: agentLeafIds } = newAgentGroupTab(cwd, title, 1);
			return { tabId, leafId: agentLeafIds[0] };
		},
		[newAgentGroupTab],
	);

	const newPrivateTab = useCallback((cwd?: string) => {
		const tabId = nextIdRef.current++;
		const leafId = nextIdRef.current++;
		setTabs((t) => [
			...t,
			{
				id: tabId,
				kind: "terminal",
				spaceId: activeSpaceIdRef.current,
				title: "private",
				cwd,
				paneTree: { kind: "leaf", id: leafId, cwd },
				activeLeafId: leafId,
				private: true,
			},
		]);
		setActiveId(tabId);
		return tabId;
	}, []);

	/**
	 * Opens a file in an editor tab.
	 *
	 * - `pin = true` (default) — opens or activates a **persistent** tab.
	 *   If the path is currently in the preview slot it is promoted in-place.
	 *   Use this for programmatic opens (AI diff, New File dialog, etc.).
	 * - `pin = false` — VSCode-style **preview** tab. A single shared slot is
	 *   reused: if a persistent tab for the path already exists it is activated;
	 *   otherwise the current preview slot is replaced with the new path.
	 */
	const openFileTab = useCallback(
		(path: string, pin = true, options?: OpenFileTabOptions) => {
		const spaceId = options?.spaceId ?? activeSpaceIdRef.current;
		const activate = options?.activate ?? true;
		let targetId: number | null = null;
		setTabs((curr) => {
			if (pin) {
				// Persistent open: find any existing editor tab, pin it if needed.
				const existing = curr.find(
					(t) => t.kind === "editor" && samePath(t.path, path),
				);
				if (existing) {
					targetId = existing.id;
					if ((existing as EditorTab).preview) {
						return curr.map((t) =>
							t.id === existing.id ? { ...t, preview: false } : t,
						);
					}
					return curr;
				}
				const id = nextIdRef.current++;
				targetId = id;
				return [
					...curr,
					{
						id,
						kind: "editor",
						spaceId,
						title: basename(path),
						path,
						dirty: false,
						preview: false,
					} satisfies EditorTab,
				];
			} else {
				// Preview open: persistent tab for this path takes priority.
				const persistent = curr.find(
					(t) =>
						t.kind === "editor" && samePath(t.path, path) && !(t as EditorTab).preview,
				);
				if (persistent) {
					targetId = persistent.id;
					return curr;
				}
				// Reuse the slot if it already shows the same path.
				const existingPreview = curr.find(
					(t) =>
						t.kind === "editor" && samePath(t.path, path) && (t as EditorTab).preview,
				);
				if (existingPreview) {
					targetId = existingPreview.id;
					return curr;
				}
				// Replace the current preview slot, or append a new one.
				const previewIdx = curr.findIndex(
					(t) => t.kind === "editor" && (t as EditorTab).preview,
				);
				const id = nextIdRef.current++;
				targetId = id;
				const tab: EditorTab = {
					id,
					kind: "editor",
					spaceId: activeSpaceIdRef.current,
					title: basename(path),
					path,
					dirty: false,
					preview: true,
				};
				if (previewIdx === -1) return [...curr, tab];
				const next = [...curr];
				next[previewIdx] = tab;
				return next;
			}
		});
			if (targetId !== null && activate) setActiveId(targetId);
			return targetId as number | null;
		},
		[],
	);

	/**
	 * Promotes a preview tab to a persistent one. Called on double-click of the
	 * tab title in the tab bar. Dirty edits also auto-promote (see `updateTab`).
	 */
	const pinTab = useCallback((id: number) => {
		setTabs((curr) =>
			curr.map((t) => {
				if (t.id !== id) return t;
				if ((t.kind === "editor" || t.kind === "git-diff") && t.preview) {
					return { ...t, preview: false };
				}
				return t;
			}),
		);
	}, []);

	const openAiDiffTab = useCallback(
		(input: {
			path: string;
			originalContent: string;
			proposedContent: string;
			approvalId: string;
			isNewFile: boolean;
		}) => {
			let targetId: number | null = null;
			setTabs((curr) => {
				const existing = curr.find(
					(t) => t.kind === "ai-diff" && t.approvalId === input.approvalId,
				);
				if (existing) {
					targetId = existing.id;
					return curr;
				}
				const id = nextIdRef.current++;
				targetId = id;
				const title = `${basename(input.path)} (AI diff)`;
				return [
					...curr,
					{
						id,
						kind: "ai-diff",
						title,
						path: input.path,
						originalContent: input.originalContent,
						proposedContent: input.proposedContent,
						approvalId: input.approvalId,
						status: "pending",
						isNewFile: input.isNewFile,
					},
				];
			});
			if (targetId !== null) setActiveId(targetId);
			return targetId as number | null;
		},
		[],
	);

	const setAiDiffStatus = useCallback(
		(approvalId: string, status: AiDiffStatus) => {
			setTabs((curr) =>
				curr.map((t) =>
					t.kind === "ai-diff" && t.approvalId === approvalId
						? { ...t, status }
						: t,
				),
			);
		},
		[],
	);

	const closeAiDiffTab = useCallback((approvalId: string) => {
		setTabs((curr) => {
			const target = curr.find(
				(t) => t.kind === "ai-diff" && t.approvalId === approvalId,
			);
			if (!target || curr.length <= 1) {
				if (!target) return curr;
				return curr.map((t) =>
					t.kind === "ai-diff" && t.approvalId === approvalId
						? { ...t, status: "approved" as AiDiffStatus }
						: t,
				);
			}
			const idx = curr.findIndex((t) => t.id === target.id);
			const next = curr.filter((t) => t.id !== target.id);
			setActiveId((active) =>
				target.id === active ? next[Math.max(0, idx - 1)].id : active,
			);
			return next;
		});
	}, []);

	const newPreviewTab = useCallback((url: string) => {
		const id = nextIdRef.current++;
		setTabs((t) => [
			...t,
			{
				id,
				kind: "preview",
				spaceId: activeSpaceIdRef.current,
				title: titleFromUrl(url),
				url,
			},
		]);
		setActiveId(id);
		return id;
	}, []);

	const newMarkdownTab = useCallback((path: string) => {
		let targetId: number | null = null;
		setTabs((curr) => {
			const existing = curr.find(
				(t) => t.kind === "markdown" && samePath(t.path, path),
			);
			if (existing) {
				targetId = existing.id;
				return curr;
			}
			const id = nextIdRef.current++;
			targetId = id;
			return [
				...curr,
				{
					id,
					kind: "markdown",
					spaceId: activeSpaceIdRef.current,
					title: basename(path),
					path,
				},
			];
		});
		if (targetId !== null) setActiveId(targetId);
		return targetId;
	}, []);

	const openGitDiffTab = useCallback(
		(input: GitDiffOpenInput, pin = false) => {
			const curr = tabsRef.current;
			const plan = planGitDiffOpen(
				curr,
				input,
				activeSpaceIdRef.current,
				pin,
				() => nextIdRef.current++,
			);
			if (plan.tabs !== curr) {
				setTabs(plan.tabs);
			}
			setActiveId(plan.targetId);
			return plan.targetId;
		},
		[],
	);

	/**
	 * Find-or-create this space's dedicated Run terminal. It shows in the Run
	 * panel under the editor, so the active tab stays where the user is.
	 */
	const openRunTerminal = useCallback((spec: RunSpec) => {
		const curr = tabsRef.current;
		const plan = planRunTarget(
			curr,
			activeSpaceIdRef.current,
			() => nextIdRef.current++,
			spec,
		);
		if (plan.tabs !== curr) {
			setTabs(plan.tabs);
		}
		const target = plan.tabs.find((t) => t.id === plan.tabId);
		return {
			spaceId: activeSpaceIdRef.current,
			tabId: plan.tabId,
			leafId: plan.leafId,
			created: plan.created,
			shellPath:
				target?.kind === "terminal" ? (target.shellPath ?? null) : null,
		};
	}, []);

	const openCommitHistoryTab = useCallback(
		(input: { repoRoot: string; branch?: string | null }) => {
			const curr = tabsRef.current;
			const plan = planCommitHistoryOpen(
				curr,
				input,
				activeSpaceIdRef.current,
				() => nextIdRef.current++,
			);
			if (plan.tabs !== curr) {
				setTabs(plan.tabs);
			}
			setActiveId(plan.targetId);
			return plan.targetId;
		},
		[],
	);

	const openCommitFileDiffTab = useCallback(
		(input: {
			repoRoot: string;
			sha: string;
			shortSha: string;
			subject: string;
			path: string;
			originalPath: string | null;
		}) => {
			const curr = tabsRef.current;
			const existing = curr.find(
				(t) =>
					t.kind === "git-commit-file" &&
					t.repoRoot === input.repoRoot &&
					t.sha === input.sha &&
					t.path === input.path,
			);
			const title = `${basename(input.path)} @ ${input.shortSha}`;
			if (existing) {
				const nextTabs = curr.map((t) =>
					t.id === existing.id
						? {
								...t,
								title,
								subject: input.subject,
								originalPath: input.originalPath,
							}
						: t,
				);
				setTabs(nextTabs);
				setActiveId(existing.id);
				return existing.id;
			}
			const id = nextIdRef.current++;
			const nextTabs = [
				...curr,
				{
					id,
					kind: "git-commit-file",
					title,
					repoRoot: input.repoRoot,
					sha: input.sha,
					shortSha: input.shortSha,
					subject: input.subject,
					path: input.path,
					originalPath: input.originalPath,
				} satisfies GitCommitFileDiffTab,
			];
			setTabs(nextTabs);
			setActiveId(id);
			return id;
		},
		[],
	);

	const closeTab = useCallback((id: number) => {
		if (tabsRef.current.length > 1) {
			recordClosedTabs(tabsRef.current.filter((t) => t.id === id));
		}
		let toDispose: number[] = [];
		setTabs((curr) => {
			if (curr.length <= 1) return curr;
			const idx = curr.findIndex((t) => t.id === id);
			const target = curr[idx];
			if (target && target.kind === "terminal") {
				toDispose = leafIds(target.paneTree);
			}
			const next = curr.filter((t) => t.id !== id);
			setActiveId((active) =>
				id === active ? next[Math.max(0, idx - 1)].id : active,
			);
			return next;
		});
		for (const lid of toDispose) disposeSession(lid);
	}, []);

	/** Close an explicit set of tabs (Close All / Close Saved / Close Others from
	 * the tab-bar overflow menu). Disposes terminal sessions, keeps the active
	 * tab valid, and guarantees the active space is never left empty. */
	const closeTabs = useCallback((ids: number[]): void => {
		if (ids.length === 0) return;
		const idSet = new Set(ids);
		recordClosedTabs(tabsRef.current.filter((t) => idSet.has(t.id)));
		// Reserve ids up front so the setTabs updater stays side-effect free
		// (unused if no fresh tab is needed — a skipped id is harmless).
		const freshTabId = nextIdRef.current++;
		const freshLeafId = nextIdRef.current++;
		const toDispose: number[] = [];
		setTabs((curr) => {
			const remaining = curr.filter((t) => !idSet.has(t.id));
			if (remaining.length === curr.length) return curr;
			for (const t of curr) {
				if (idSet.has(t.id) && t.kind === "terminal") {
					toDispose.push(...leafIds(t.paneTree));
				}
			}
			const space = activeSpaceIdRef.current;
			const remainingInSpace = remaining.filter(
				(t) => (t.spaceId ?? DEFAULT_SPACE_ID) === space,
			);
			// Nothing left in the active space: drop in a fresh terminal there so
			// the user isn't yanked into another space (or an empty workspace).
			if (remainingInSpace.length === 0) {
				setActiveId(freshTabId);
				return [
					...remaining,
					{
						id: freshTabId,
						kind: "terminal",
						spaceId: space,
						title: "shell",
						paneTree: { kind: "leaf", id: freshLeafId },
						activeLeafId: freshLeafId,
					},
				];
			}
			setActiveId((active) =>
				idSet.has(active)
					? remainingInSpace[remainingInSpace.length - 1].id
					: active,
			);
			return remaining;
		});
		for (const lid of toDispose) disposeSession(lid);
	}, []);

	const closeOtherTabs = useCallback((keepId: number): void => {
		if (tabsRef.current.some((t) => t.id === keepId)) {
			recordClosedTabs(tabsRef.current.filter((t) => t.id !== keepId));
		}
		const toDispose: number[] = [];
		setTabs((curr) => {
			const keep = curr.find((t) => t.id === keepId);
			if (!keep || curr.length <= 1) return curr;
			for (const t of curr) {
				if (t.id !== keepId && t.kind === "terminal") {
					toDispose.push(...leafIds(t.paneTree));
				}
			}
			return [keep];
		});
		setActiveId(keepId);
		for (const lid of toDispose) disposeSession(lid);
	}, []);

	/**
	 * Open a terminal tab from a layout template (saved layouts). Returns the
	 * new leaf ids in tree order so callers can start commands in them.
	 */
	const openTerminalLayout = useCallback(
		(template: PaneNode, title: string): { tabId: number; leaves: number[] } => {
			const tabId = nextIdRef.current++;
			const { tree, leaves } = reidTree(template, () => nextIdRef.current++);
			setTabs((curr) => [
				...curr,
				{
					id: tabId,
					kind: "terminal",
					spaceId: activeSpaceIdRef.current,
					title,
					customTitle: title,
					cwd: findLeafCwd(tree, leaves[0]),
					paneTree: tree,
					activeLeafId: leaves[0],
				},
			]);
			setActiveId(tabId);
			return { tabId, leaves };
		},
		[],
	);

	/** Reopen a recently closed tab (most recent by default). */
	const reopenClosedTab = useCallback(
		(index = 0): boolean => {
			const entry = takeClosedTab(index);
			if (!entry) return false;
			if (entry.kind === "editor") {
				openFileTab(entry.path, true);
				return true;
			}
			if (entry.kind === "markdown") {
				newMarkdownTab(entry.path);
				return true;
			}
			if (entry.kind === "preview") {
				newPreviewTab(entry.url);
				return true;
			}
			const tabId = nextIdRef.current++;
			const { tree, leaves } = reidTree(entry.tree, () => nextIdRef.current++);
			const activeLeafId = leaves[Math.min(entry.activeIndex, leaves.length - 1)];
			const firstCwd = findLeafCwd(tree, leaves[0]);
			setTabs((curr) => [
				...curr,
				{
					id: tabId,
					kind: "terminal",
					spaceId: activeSpaceIdRef.current,
					title: entry.title,
					customTitle: entry.customTitle,
					cwd: firstCwd,
					shellPath: entry.shellPath,
					blocks: entry.blocks,
					paneTree: tree,
					activeLeafId,
				},
			]);
			setActiveId(tabId);
			return true;
		},
		[openFileTab, newMarkdownTab, newPreviewTab],
	);

	const updateTab = useCallback((id: number, patch: TabPatch) => {
		setTabs((t) =>
			t.map((x) => {
				if (x.id !== id) return x;
				if (x.kind === "terminal") {
					return {
						...x,
						...(patch.title !== undefined && { title: patch.title }),
						...(patch.cwd !== undefined && { cwd: patch.cwd }),
						...(patch.customTitle !== undefined && {
							customTitle:
								patch.customTitle === "" ? undefined : patch.customTitle,
						}),
						...(patch.paneTree !== undefined && { paneTree: patch.paneTree }),
					};
				}
				if (x.kind === "preview") {
					return {
						...x,
						...(patch.title !== undefined && { title: patch.title }),
						...(patch.url !== undefined && {
							url: patch.url,
							title: patch.title ?? titleFromUrl(patch.url),
						}),
					};
				}
				if (x.kind === "markdown") {
					return {
						...x,
						...(patch.title !== undefined && { title: patch.title }),
					};
				}
				if (x.kind === "settings") {
					return {
						...x,
						...(patch.title !== undefined && { title: patch.title }),
						...(patch.section !== undefined && { section: patch.section }),
					};
				}
				// editor tab: auto-promote from preview the moment the file becomes dirty.
				const autoPin =
					patch.dirty === true && (x as EditorTab).preview
						? { preview: false }
						: {};
				return {
					...x,
					...autoPin,
					...(patch.title !== undefined && { title: patch.title }),
					...(patch.dirty !== undefined && { dirty: patch.dirty }),
					...(patch.path !== undefined && { path: patch.path }),
				};
			}),
		);
	}, []);

	const selectByIndex = useCallback(
		(idx: number, spaceId: string = DEFAULT_SPACE_ID) => {
			// Scope Cmd+number to the active space so index N picks that space's
			// Nth tab, not the Nth tab across every space.
			const t = pickTabBySpaceIndex(tabs, idx, spaceId);
			if (t) setActiveId(t.id);
		},
		[tabs],
	);

	/** Update a leaf's cwd; mirror to the tab's `cwd` when the leaf is active.
	 * Bails out without setTabs when nothing actually changed — shell integration
	 * re-emits OSC 7 on every prompt, including empty Enters, so this fires at
	 * keystroke rate. Always-setTabs there cascades a paneTree re-render across
	 * every open tab. */
	const setLeafName = useCallback((leafId: number, name: string) => {
		setTabs((curr) =>
			curr.map((t) => {
				if (t.kind !== "terminal" || !hasLeaf(t.paneTree, leafId)) return t;
				const paneTree = setLeafNameInTree(t.paneTree, leafId, name);
				return paneTree === t.paneTree ? t : { ...t, paneTree };
			}),
		);
	}, []);

	const setLeafCwd = useCallback((leafId: number, cwd: string) => {
		setTabs((curr) => {
			let changed = false;
			const next = curr.map((t) => {
				if (t.kind !== "terminal" || !hasLeaf(t.paneTree, leafId)) return t;
				const paneTree = setLeafCwdInTree(t.paneTree, leafId, cwd);
				const isActive = t.activeLeafId === leafId;
				const cwdChanged = isActive && t.cwd !== cwd;
				if (paneTree === t.paneTree && !cwdChanged) return t;
				changed = true;
				return { ...t, paneTree, ...(cwdChanged && { cwd }) };
			});
			return changed ? next : curr;
		});
	}, []);

	const focusPane = useCallback((tabId: number, leafId: number) => {
		setTabs((curr) =>
			curr.map((t) => {
				if (t.id !== tabId || t.kind !== "terminal") return t;
				if (!hasLeaf(t.paneTree, leafId)) return t;
				if (t.activeLeafId === leafId) return t;
				const cwd = findLeafCwd(t.paneTree, leafId);
				return {
					...t,
					activeLeafId: leafId,
					...(cwd !== undefined && { cwd }),
				};
			}),
		);
	}, []);

	const focusNextPaneInTab = useCallback((tabId: number, delta: 1 | -1) => {
		setTabs((curr) =>
			curr.map((t) => {
				if (t.id !== tabId || t.kind !== "terminal") return t;
				const next = nextLeafId(t.paneTree, t.activeLeafId, delta);
				if (next === t.activeLeafId) return t;
				const cwd = findLeafCwd(t.paneTree, next);
				return { ...t, activeLeafId: next, ...(cwd !== undefined && { cwd }) };
			}),
		);
	}, []);

	/** Split the active leaf of `tabId` along `dir`. Returns the new leaf id.
	 *  Pass `focusNew = false` to keep focus on the existing pane. */
	const splitActivePane = useCallback(
		(tabId: number, dir: SplitDir, focusNew = true): number | null => {
			let newLeafId: number | null = null;
			setTabs((curr) =>
				curr.map((t) => {
					if (t.id !== tabId || t.kind !== "terminal") return t;
					if (leafIds(t.paneTree).length >= MAX_PANES_PER_TAB) return t;
					const splitId = nextIdRef.current++;
					const leafId = nextIdRef.current++;
					newLeafId = leafId;
					const paneTree = splitLeaf(
						t.paneTree,
						t.activeLeafId,
						splitId,
						leafId,
						dir,
						t.cwd,
					);
					return {
						...t,
						paneTree,
						activeLeafId: focusNew ? leafId : t.activeLeafId,
					};
				}),
			);
			return newLeafId;
		},
		[],
	);

	/**
	 * Move the active pane one position in `direction`, keeping focus on it.
	 * `liveBounds` are the measured on-screen rects so a manually resized
	 * layout targets the pane the user actually sees.
	 */
	const swapActivePaneInDirection = useCallback(
		(
			tabId: number,
			direction: PaneDirection,
			liveBounds?: PaneBounds[],
		): void => {
			setTabs((curr) =>
				curr.map((t) => {
					if (t.id !== tabId || t.kind !== "terminal") return t;
					const paneTree = swapLeafInDirection(
						t.paneTree,
						t.activeLeafId,
						direction,
						liveBounds,
					);
					return paneTree === t.paneTree ? t : { ...t, paneTree };
				}),
			);
		},
		[],
	);

	const closePaneByLeaf = useCallback((leafId: number): void => {
		let didRemove = false;
		setTabs((curr) => {
			const tab = curr.find(
				(t) => t.kind === "terminal" && hasLeaf(t.paneTree, leafId),
			);
			if (!tab || tab.kind !== "terminal") return curr;
			const newTree = removeLeaf(tab.paneTree, leafId);
			if (newTree === null) {
				if (curr.length <= 1) return curr;
				const idx = curr.findIndex((x) => x.id === tab.id);
				const next = curr.filter((x) => x.id !== tab.id);
				setActiveId((active) =>
					active === tab.id ? next[Math.max(0, idx - 1)].id : active,
				);
				didRemove = true;
				return next;
			}
			const remaining = leafIds(newTree);
			let newActive = tab.activeLeafId;
			if (tab.activeLeafId === leafId) {
				const sib = siblingLeafOf(tab.paneTree, leafId);
				newActive = sib && remaining.includes(sib) ? sib : remaining[0];
			}
			didRemove = true;
			return curr.map((x) =>
				x.id === tab.id
					? { ...x, paneTree: newTree, activeLeafId: newActive }
					: x,
			);
		});
		if (didRemove) disposeSession(leafId);
	}, []);

	const closeActivePane = useCallback((tabId: number): boolean => {
		let closedTab = false;
		let removedLeaf: number | null = null;
		setTabs((curr) => {
			const t = curr.find((x) => x.id === tabId);
			if (!t || t.kind !== "terminal") return curr;
			const target = t.activeLeafId;
			const newTree = removeLeaf(t.paneTree, target);
			if (newTree === null) {
				if (curr.length <= 1) return curr;
				const idx = curr.findIndex((x) => x.id === tabId);
				const next = curr.filter((x) => x.id !== tabId);
				setActiveId((active) =>
					active === tabId ? next[Math.max(0, idx - 1)].id : active,
				);
				closedTab = true;
				removedLeaf = target;
				return next;
			}
			const remaining = leafIds(newTree);
			const sib = siblingLeafOf(t.paneTree, target);
			const newActive = sib && remaining.includes(sib) ? sib : remaining[0];
			removedLeaf = target;
			return curr.map((x) =>
				x.id === tabId
					? { ...x, paneTree: newTree, activeLeafId: newActive }
					: x,
			);
		});
		if (removedLeaf !== null) disposeSession(removedLeaf);
		return closedTab;
	}, []);

	const reorderTabs = useCallback((fromId: number, toId: number) => {
		if (fromId === toId) return;
		setTabs((curr) => {
			const fromIdx = curr.findIndex((t) => t.id === fromId);
			const toIdx = curr.findIndex((t) => t.id === toId);
			if (fromIdx < 0 || toIdx < 0) return curr;
			const next = [...curr];
			const [moved] = next.splice(fromIdx, 1);
			next.splice(toIdx, 0, moved);
			return next;
		});
	}, []);

	const openSettingsTab = useCallback((section?: string) => {
		let targetId: number | null = null;
		setTabs((curr) => {
			const existing = curr.find((t) => t.kind === "settings");
			if (existing) {
				targetId = existing.id;
				return section
					? curr.map((t) => (t.id === existing.id ? { ...t, section } : t))
					: curr;
			}
			const id = nextIdRef.current++;
			targetId = id;
			return [
				...curr,
				{
					id,
					kind: "settings",
					spaceId: activeSpaceIdRef.current,
					title: "Settings",
					section,
				} satisfies SettingsViewTab,
			];
		});
		if (targetId !== null) setActiveId(targetId);
		return targetId as number | null;
	}, []);

	const resetWorkspace = useCallback((cwd?: string) => {
		const tabId = nextIdRef.current++;
		const leafId = nextIdRef.current++;
		let toDispose: number[] = [];
		setTabs((curr) => {
			toDispose = curr.flatMap((t) =>
				t.kind === "terminal" ? leafIds(t.paneTree) : [],
			);
			return [
				{
					id: tabId,
					kind: "terminal",
					spaceId: activeSpaceIdRef.current,
					title: "shell",
					cwd,
					paneTree: { kind: "leaf", id: leafId, cwd },
					activeLeafId: leafId,
				},
			];
		});
		setActiveId(tabId);
		for (const lid of toDispose) disposeSession(lid);
	}, []);

	/** tmux break-pane: move one pane of a split into its own tab, keeping its
	 *  live session. Returns the new tab id, or null when it is the only pane. */
	const breakPaneToTab = useCallback((leafId: number): number | null => {
		const src = tabsRef.current.find(
			(t) => t.kind === "terminal" && hasLeaf(t.paneTree, leafId),
		);
		if (!src || src.kind !== "terminal") return null;
		const remaining = removeLeaf(src.paneTree, leafId);
		if (remaining === null) return null;
		const tabId = nextIdRef.current++;
		const cwd = findLeafCwd(src.paneTree, leafId) ?? src.cwd;
		setTabs((curr) => {
			const t = curr.find((x) => x.id === src.id);
			if (!t || t.kind !== "terminal" || !hasLeaf(t.paneTree, leafId)) return curr;
			const tree = removeLeaf(t.paneTree, leafId);
			if (tree === null) return curr;
			const left = leafIds(tree);
			const idx = curr.findIndex((x) => x.id === t.id);
			const moved: Tab = {
				id: tabId,
				kind: "terminal",
				spaceId: t.spaceId,
				title: t.title,
				cwd,
				shellPath: t.shellPath,
				paneTree: { kind: "leaf", id: leafId, cwd },
				activeLeafId: leafId,
			};
			const next = curr.map((x) =>
				x.id === t.id
					? {
							...t,
							paneTree: tree,
							activeLeafId: left.includes(t.activeLeafId) ? t.activeLeafId : left[0],
						}
					: x,
			);
			next.splice(idx + 1, 0, moved);
			return next;
		});
		setActiveId(tabId);
		return tabId;
	}, []);

	/** tmux join-pane: move every pane of `srcId` into `dstId` as a split. */
	const joinTabInto = useCallback(
		(srcId: number, dstId: number, dir: SplitDir = "row"): boolean => {
			const src = tabsRef.current.find((t) => t.id === srcId);
			const dst = tabsRef.current.find((t) => t.id === dstId);
			if (src?.kind !== "terminal" || dst?.kind !== "terminal" || srcId === dstId) return false;
			if (leafIds(src.paneTree).length + leafIds(dst.paneTree).length > MAX_PANES_PER_TAB) return false;
			const splitId = nextIdRef.current++;
			setTabs((curr) => {
				const s = curr.find((t) => t.id === srcId);
				const d = curr.find((t) => t.id === dstId);
				if (s?.kind !== "terminal" || d?.kind !== "terminal") return curr;
				return curr
					.filter((t) => t.id !== srcId)
					.map((t) =>
						t.id === dstId
							? {
									...d,
									paneTree: { kind: "split", id: splitId, dir, children: [d.paneTree, s.paneTree] },
									activeLeafId: s.activeLeafId,
								}
							: t,
					);
			});
			setActiveId(dstId);
			return true;
		},
		[],
	);

	return {
		tabs,
		activeId,
		setActiveId,
		allocId,
		replaceTabs,
		newTab,
		newBlockTab,
		newTabInSpace,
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
		openGitDiffTab,
		openRunTerminal,
		openCommitHistoryTab,
		openCommitFileDiffTab,
		setAiDiffStatus,
		closeAiDiffTab,
		closeTab,
		closeOtherTabs,
		closeTabs,
		reopenClosedTab,
		openTerminalLayout,
		breakPaneToTab,
		joinTabInto,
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
		closePaneByLeaf,
		resetWorkspace,
		openSettingsTab,
	};
}
