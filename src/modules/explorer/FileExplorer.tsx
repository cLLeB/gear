import { PanelState } from "@/components/ui/panel-state";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  CollapseIcon,
  FileAddIcon,
  Folder01Icon,
  FolderAddIcon,
  Refresh01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { ExplorerSearch, type ExplorerSearchHandle } from "./ExplorerSearch";
import { EntryRow, PendingRow, StatusRow } from "./TreeRow";
import { InlineInput } from "./InlineInput";
import { toast } from "sonner";
import { useExplorerClipboard } from "./lib/clipboard";
import { importsNote, withImports } from "@/modules/lsp/lib/fileMoves";
import { copyToClipboard, revealInFinder } from "./lib/contextActions";
import { pasteInto } from "./lib/pasteRunner";
import { baseName, type MoveOps, type MoveOutcome, parentDir, planDragMove, runDragMove, undoGroups } from "./lib/dragMove";
import { dragHasFsPaths, readFsPaths } from "@/lib/pathDrag";
import { invoke } from "@tauri-apps/api/core";
import { IS_MAC, IS_WINDOWS, REVEAL_LABEL } from "@/lib/platform";
import { quickPick } from "@/modules/quick-pick";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { fileIconUrl, folderIconUrl } from "./lib/iconResolver";
import { COMPACT_CONTENT, COMPACT_ITEM } from "./lib/menuItemClass";
import { cn } from "@/lib/utils";
import { useExplorerFileDrop } from "./lib/useExplorerFileDrop";
import { useFileTree } from "./lib/useFileTree";
import { useGlobalShortcuts } from "@/modules/shortcuts";

export type FileExplorerHandle = {
  focus: () => void;
  isFocused: () => boolean;
  focusSearch: () => void;
};

type Props = {
  rootPath: string | null;
  /** Path of the active editor/markdown tab, highlighted in the tree. */
  activeFilePath?: string | null;
  onOpenFile: (path: string, pin?: boolean) => void;
  onPathRenamed?: (from: string, to: string) => void;
  onPathDeleted?: (path: string) => void;
  onRevealInTerminal?: (path: string) => void;
  onOpenInSourceControl?: (path: string) => void;
  onOpenGitHistory?: (path: string) => void;
  onAttachToAgent?: (path: string) => void;
  onOpenMarkdownPreview?: (path: string) => void;
  onRunFile?: (path: string) => void;
  canRunPath?: (path: string) => boolean;
};

type Row =
  | {
      kind: "entry";
      key: string;
      path: string;
      name: string;
      isDir: boolean;
      isExpanded: boolean;
      depth: number;
      size: number;
      mtime: number;
    }
  | {
      kind: "rename";
      key: string;
      path: string;
      name: string;
      isDir: boolean;
      depth: number;
    }
  | { kind: "pending"; key: string; depth: number; pendingKind: "file" | "dir" }
  | {
      kind: "status";
      key: string;
      depth: number;
      tone: "muted" | "error";
      message: string;
    };

const ROW_HEIGHT = 24;
const OVERSCAN = 8;

function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : path;
}

function buildRows(
  rootPath: string,
  tree: ReturnType<typeof useFileTree>,
): { rows: Row[]; entryIndexByPath: Map<string, number> } {
  const rows: Row[] = [];
  const entryIndexByPath = new Map<string, number>();

  const walk = (parent: string, depth: number) => {
    const node = tree.nodes[parent];
    if (!node || node.status !== "loaded") return;
    for (const entry of node.entries) {
      const path = tree.joinPath(parent, entry.name);
      const isDir = entry.kind === "dir";
      const expanded = isDir && tree.expanded.has(path);
      const isRenaming = tree.renaming === path;
      if (isRenaming) {
        rows.push({
          kind: "rename",
          key: `rename:${path}`,
          path,
          name: entry.name,
          isDir,
          depth,
        });
      } else {
        entryIndexByPath.set(path, rows.length);
        rows.push({
          kind: "entry",
          key: path,
          path,
          name: entry.name,
          isDir,
          isExpanded: expanded,
          depth,
          size: entry.size,
          mtime: entry.mtime,
        });
      }
      if (isDir && expanded) {
        const child = tree.nodes[path];
        if (tree.pendingCreate?.parentPath === path) {
          rows.push({
            kind: "pending",
            key: `pending:${path}`,
            depth: depth + 1,
            pendingKind: tree.pendingCreate.kind,
          });
        }
        if (child?.status === "loading") {
          rows.push({
            kind: "status",
            key: `loading:${path}`,
            depth: depth + 1,
            tone: "muted",
            message: "Loading…",
          });
        } else if (child?.status === "error") {
          rows.push({
            kind: "status",
            key: `error:${path}`,
            depth: depth + 1,
            tone: "error",
            message: child.message,
          });
        } else if (child?.status === "loaded") {
          walk(path, depth + 1);
        }
      }
    }
  };

  walk(rootPath, 0);
  return { rows, entryIndexByPath };
}

export const FileExplorer = forwardRef<FileExplorerHandle, Props>(
  function FileExplorer(
    {
      rootPath,
      activeFilePath,
      onOpenFile,
      onPathRenamed,
      onPathDeleted,
      onRevealInTerminal,
      onOpenInSourceControl,
      onOpenGitHistory,
      onAttachToAgent,
      onOpenMarkdownPreview,
      onRunFile,
      canRunPath,
    },
    ref,
  ) {
    const tree = useFileTree(rootPath, { onPathRenamed, onPathDeleted });
    const [selectedPaths, setSelectedPaths] = useState<ReadonlySet<string>>(
      new Set(),
    );
    const [anchorPath, setAnchorPath] = useState<string | null>(null);
    const selectedPathsRef = useRef<ReadonlySet<string>>(new Set());
    selectedPathsRef.current = selectedPaths;
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const [isSearchActive, setIsSearchActive] = useState(false);
    const searchRef = useRef<ExplorerSearchHandle>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);

    const { rows, entryIndexByPath } = useMemo(() => {
      if (!rootPath)
        return {
          rows: [] as Row[],
          entryIndexByPath: new Map<string, number>(),
        };
      return buildRows(rootPath, tree);
    }, [
      rootPath,
      tree.nodes,
      tree.expanded,
      tree.renaming,
      tree.pendingCreate,
      tree,
    ]);

    // Accept files/folders dragged in from the OS (Windows Explorer, Finder…).
    const dirByPath = useMemo(() => {
      const m = new Map<string, boolean>();
      for (const r of rows) if (r.kind === "entry") m.set(r.path, r.isDir);
      return m;
    }, [rows]);
    const fileDrop = useExplorerFileDrop({
      rootPath,
      isDir: (p) => dirByPath.get(p),
      onCopied: tree.refresh,
    });

    const entryPaths = useMemo<string[]>(() => {
      const out: string[] = [];
      for (const row of rows) if (row.kind === "entry") out.push(row.path);
      return out;
    }, [rows]);

    useEffect(() => {
      setSelectedPaths((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set([...prev].filter((p) => entryIndexByPath.has(p)));
        return next.size === prev.size ? prev : next;
      });
      setAnchorPath((prev) =>
        prev !== null && entryIndexByPath.has(prev) ? prev : null,
      );
    }, [entryIndexByPath]);

    const getSelectedPaths = useCallback(
      () => Array.from(selectedPathsRef.current),
      [],
    );

    const handleSelectPath = useCallback(
      (path: string, event: React.MouseEvent) => {
        if (event.shiftKey && anchorPath) {
          const anchorIdx = entryPaths.indexOf(anchorPath);
          const targetIdx = entryPaths.indexOf(path);
          if (anchorIdx !== -1 && targetIdx !== -1) {
            const [start, end] =
              anchorIdx <= targetIdx
                ? [anchorIdx, targetIdx]
                : [targetIdx, anchorIdx];
            setSelectedPaths(
              new Set([
                ...selectedPathsRef.current,
                ...entryPaths.slice(start, end + 1),
              ]),
            );
          }
        } else if (event.metaKey || event.ctrlKey) {
          setSelectedPaths((prev) => {
            const next = new Set(prev);
            if (next.has(path)) next.delete(path);
            else next.add(path);
            return next;
          });
          setAnchorPath(path);
        } else {
          setSelectedPaths(new Set([path]));
          setAnchorPath(path);
        }
      },
      [anchorPath, entryPaths],
    );

    const virtualizer = useVirtualizer({
      count: rows.length,
      getScrollElement: () => scrollRef.current,
      estimateSize: () => ROW_HEIGHT,
      overscan: OVERSCAN,
      getItemKey: (index) => rows[index]?.key ?? index,
    });

    const scrollEntryIntoView = useCallback(
      (path: string) => {
        const index = entryIndexByPath.get(path);
        if (index === undefined) return;
        virtualizer.scrollToIndex(index, { align: "auto" });
      },
      [entryIndexByPath, virtualizer],
    );

    // Mirror the active editor/markdown tab into the tree: select and scroll
    // its row into view when it's present, so the explorer orients to whatever
    // file you're editing without needing a manual click.
    const lastSyncedActivePathRef = useRef<string | null>(null);
    useEffect(() => {
      if (
        !activeFilePath ||
        activeFilePath === lastSyncedActivePathRef.current
      ) {
        return;
      }
      if (!entryIndexByPath.has(activeFilePath)) return;
      lastSyncedActivePathRef.current = activeFilePath;
      setSelectedPaths(new Set([activeFilePath]));
      setAnchorPath(activeFilePath);
      requestAnimationFrame(() => scrollEntryIntoView(activeFilePath));
    }, [activeFilePath, entryIndexByPath, scrollEntryIntoView]);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          containerRef.current?.focus();
          if (anchorPath === null && entryPaths.length > 0) {
            const first = entryPaths[0];
            setSelectedPaths(new Set([first]));
            setAnchorPath(first);
            requestAnimationFrame(() => scrollEntryIntoView(first));
          }
        },
        isFocused: () => {
          const c = containerRef.current;
          if (!c) return false;
          const active = document.activeElement;
          return active instanceof Node && c.contains(active);
        },
        focusSearch: () => {
          setIsSearchOpen(true);
          searchRef.current?.focus();
        },
      }),
      [anchorPath, entryPaths, scrollEntryIntoView],
    );

    useGlobalShortcuts({
      "explorer.search": () => {
        if (searchRef.current?.isFocused()) {
          setIsSearchOpen(false);
          return;
        }
        setIsSearchOpen(true);
        searchRef.current?.focus();
      },
    });

    // Determine the best parent path for a new file/folder based on selection.
    // Selected dir → create inside it. Selected file → create alongside it.
    // Nothing selected → fall back to rootPath.
    const getCreateParent = useCallback((): string => {
      if (anchorPath) {
        const idx = entryIndexByPath.get(anchorPath);
        if (idx !== undefined) {
          const row = rows[idx];
          if (row?.kind === "entry") {
            if (row.isDir) return anchorPath;
            const slash = anchorPath.lastIndexOf("/");
            if (slash > 0) return anchorPath.slice(0, slash);
          }
        }
      }
      return rootPath ?? "";
    }, [anchorPath, entryIndexByPath, rows, rootPath]);

    // ── Copy / cut / paste ───────────────────────────────────────────────────
    // The paste target is the same directory a new file would be created in:
    // the selected folder, or the selected file's parent, or the root.
    const clipboardEntry = useExplorerClipboard((s) => s.entry);

    const handleCopyEntries = useCallback(
      (paths?: readonly string[]) => {
        const targets = paths ?? getSelectedPaths();
        if (targets.length === 0) return;
        useExplorerClipboard.getState().copy(targets);
        // Also put the paths on the OS clipboard as text, so they can be pasted
        // into a terminal or another app.
        void copyToClipboard(targets.join("\n"));
      },
      [getSelectedPaths],
    );

    const handleCutEntries = useCallback(
      (paths?: readonly string[]) => {
        const targets = paths ?? getSelectedPaths();
        if (targets.length === 0) return;
        useExplorerClipboard.getState().cut(targets);
      },
      [getSelectedPaths],
    );

    const handlePasteEntries = useCallback(
      (destDir?: string) => {
        const target = destDir ?? getCreateParent();
        if (!target) return;
        const entry = useExplorerClipboard.getState().entry;
        void pasteInto(target, entry).then((result) => {
          if (!result.ok) {
            toast.error(`Paste failed: ${result.reason}`);
            return;
          }
          // A cut is spent once pasted; a copy stays available to paste again.
          if (result.op === "move") useExplorerClipboard.getState().clear();
          for (const m of result.moved ?? []) {
            onPathRenamed?.(m.from, m.to);
            tree.refresh(parentDir(m.from));
          }
          if (result.note) toast.success(`Moved to ${baseName(target)}`, { description: result.note });
          tree.refresh(target);
          if (result.written.length > 0) {
            tree.expand(target);
            setSelectedPaths(new Set(result.written));
            setAnchorPath(result.written[0]);
          }
        });
      },
      [getCreateParent, getSelectedPaths, tree, onPathRenamed],
    );

    /** Drag a selection onto a folder: move it, asking about name clashes, with undo. */
    const handleDropPaths = useCallback(
      async (destDir: string, paths: string[]) => {
        const workspace = currentWorkspaceEnv();
        let existing: { name: string }[] = [];
        try {
          existing = await invoke<{ name: string }[]>("fs_read_dir", { path: destDir, showHidden: true, workspace });
        } catch (e) {
          toast.error(`Can't open ${baseName(destDir)}: ${String(e)}`);
          return;
        }
        const plan = planDragMove(paths, destDir, new Set(existing.map((e) => e.name)), IS_WINDOWS || IS_MAC);
        if (plan.invalid.length) toast.error(`Can't move ${plan.invalid.map(baseName).join(", ")} into itself`);
        let toMove = plan.moves;
        let replace: string[] = [];
        if (plan.conflicts.length) {
          const names = plan.conflicts.map(baseName);
          const choice = await quickPick(
            [
              { label: "Replace", detail: `Overwrite ${names.join(", ")} in ${baseName(destDir)}`, value: "replace" as const },
              { label: "Keep both", detail: "Move them in under a new name", value: "both" as const },
              { label: "Skip", detail: `Move only the ${plan.moves.length} item(s) without a clash`, value: "skip" as const },
            ],
            { title: `${names.length === 1 ? `“${names[0]}” already exists` : `${names.length} items already exist`} in ${baseName(destDir)}` },
          );
          if (!choice) return;
          if (choice === "replace") {
            replace = plan.conflicts;
            toMove = [...plan.moves, ...plan.conflicts];
          } else if (choice === "both") toMove = [...plan.moves, ...plan.conflicts];
        }
        if (!toMove.length) return;
        const ops: MoveOps = {
          move: async (source, dir) => (await invoke<string[]>("fs_move", { sources: [source], destDir: dir, workspace }))[0],
          rename: (from, to) => invoke("fs_rename", { from, to, workspace }),
          remove: (path) => invoke("fs_delete", { path, workspace }),
        };
        // A copy kept under a new name isn't where its imports could point yet.
        const known = replace.length ? toMove : plan.moves;
        const {
          result: { moved, failed, stranded },
          imports,
        } = await withImports(
          known.map((from) => ({ from, to: `${destDir}/${baseName(from)}` })),
          async () => {
            const out = await runDragMove(toMove, new Set(replace), destDir, existing.map((e) => e.name), ops, Date.now().toString(36), IS_WINDOWS || IS_MAC);
            if (!out.moved.length && out.failed.length) throw out;
            return out;
          },
        ).catch((e) => {
          if (e && typeof e === "object" && "failed" in e) return { result: e as MoveOutcome, imports: null };
          throw e;
        });
        const written = moved.map((m) => m.to);
        for (const m of moved) onPathRenamed?.(m.from, m.to);
        for (const dir of new Set([destDir, ...toMove.map(parentDir)])) tree.refresh(dir);
        if (failed.length) {
          const names = failed.map((f) => baseName(f.path)).join(", ");
          toast.error(moved.length ? `Some items could not be moved: ${names}` : `Move failed: ${names}`, { description: failed[0].reason });
        }
        if (stranded.length) toast.warning(`The replaced item was kept as ${stranded.map(baseName).join(", ")}`);
        if (!moved.length) return;
        tree.expand(destDir);
        setSelectedPaths(new Set(written));
        setAnchorPath(written[0] ?? null);
        toast.success(`Moved ${written.length === 1 ? baseName(written[0]) : `${written.length} items`} to ${baseName(destDir)}`, {
          description: imports ? importsNote(imports) : undefined,
          action: replace.length
            ? undefined
            : {
                label: "Undo",
                onClick: () => {
                  void (async () => {
                    for (const [dir, items] of undoGroups(moved)) {
                      const { result: back } = await withImports(
                        items.map((from) => ({ from, to: `${dir}/${baseName(from)}` })),
                        () => invoke<string[]>("fs_move", { sources: items, destDir: dir, workspace }),
                      );
                      items.forEach((to, i) => onPathRenamed?.(to, back[i]));
                      tree.refresh(dir);
                    }
                    tree.refresh(destDir);
                  })().catch((e) => toast.error(`Undo failed: ${String(e)}`));
                },
              },
        });
      },
      [tree, onPathRenamed],
    );

    if (!rootPath) {
      return (
        <div className="flex h-full flex-col justify-center">
          <PanelState icon={Folder01Icon} title="No folder open">
            The explorer follows your terminal: cd into a project folder there, or start Gear in one.
          </PanelState>
        </div>
      );
    }

    const root = tree.nodes[rootPath];
    const pendingAtRoot =
      tree.pendingCreate?.parentPath === rootPath ? tree.pendingCreate : null;

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (tree.renaming || tree.pendingCreate || isSearchOpen) return;
      const target = e.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable
      )
        return;

      // Checked before the empty-tree guard: pasting into an empty folder is
      // exactly when the user needs it most.
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        switch (e.key.toLowerCase()) {
          case "c":
            e.preventDefault();
            handleCopyEntries();
            return;
          case "x":
            e.preventDefault();
            handleCutEntries();
            return;
          case "v":
            e.preventDefault();
            handlePasteEntries();
            return;
        }
      }

      if (entryPaths.length === 0) return;

      const currentIdx = anchorPath ? entryPaths.indexOf(anchorPath) : -1;
      const move = (next: number) => {
        const clamped = Math.max(0, Math.min(entryPaths.length - 1, next));
        const path = entryPaths[clamped];
        setSelectedPaths(new Set([path]));
        setAnchorPath(path);
        requestAnimationFrame(() => scrollEntryIntoView(path));
      };

      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          move(currentIdx < 0 ? 0 : currentIdx + 1);
          break;
        case "ArrowUp":
          e.preventDefault();
          move(currentIdx < 0 ? entryPaths.length - 1 : currentIdx - 1);
          break;
        case "ArrowRight": {
          if (currentIdx < 0) return;
          e.preventDefault();
          const path = entryPaths[currentIdx];
          const idx = entryIndexByPath.get(path);
          if (idx === undefined) break;
          const row = rows[idx];
          if (row.kind !== "entry") break;
          if (row.isDir) {
            if (!row.isExpanded) tree.toggle(row.path);
            else move(currentIdx + 1);
          }
          break;
        }
        case "ArrowLeft": {
          if (currentIdx < 0) return;
          e.preventDefault();
          const path = entryPaths[currentIdx];
          const idx = entryIndexByPath.get(path);
          if (idx === undefined) break;
          const row = rows[idx];
          if (row.kind !== "entry") break;
          if (row.isDir && row.isExpanded) {
            tree.toggle(row.path);
          } else {
            const parent = row.path.slice(0, row.path.lastIndexOf("/"));
            if (parent && parent !== rootPath) {
              setSelectedPaths(new Set([parent]));
              setAnchorPath(parent);
            }
          }
          break;
        }
        case "F2": {
          if (currentIdx < 0) return;
          e.preventDefault();
          tree.beginRename(entryPaths[currentIdx]);
          break;
        }
        case "Enter": {
          if (currentIdx < 0) return;
          e.preventDefault();
          const path = entryPaths[currentIdx];
          const idx = entryIndexByPath.get(path);
          if (idx === undefined) break;
          const row = rows[idx];
          if (row.kind !== "entry") break;
          if (row.isDir) tree.toggle(row.path);
          else onOpenFile(row.path);
          break;
        }
      }
    };

    const renderRow = (row: Row) => {
      switch (row.kind) {
        case "entry":
        case "rename": {
          return (
            <EntryRow
              path={row.path}
              name={row.name}
              isDir={row.isDir}
              isExpanded={row.kind === "entry" ? row.isExpanded : false}
              depth={row.depth}
              rootPath={rootPath}
              tree={tree}
              isSelected={selectedPaths.has(row.path)}
              isRenaming={row.kind === "rename"}
              selectedCount={selectedPaths.size}
              size={row.kind === "entry" ? row.size : undefined}
              mtime={row.kind === "entry" ? row.mtime : undefined}
              onOpenFile={onOpenFile}
              onSelectPath={handleSelectPath}
              onGetSelectedPaths={getSelectedPaths}
              onRevealInTerminal={onRevealInTerminal}
              onOpenInSourceControl={onOpenInSourceControl}
              onOpenGitHistory={onOpenGitHistory}
              onAttachToAgent={onAttachToAgent}
              onOpenMarkdownPreview={onOpenMarkdownPreview}
              onRunFile={onRunFile}
              canRunPath={canRunPath}
              onCopyEntries={handleCopyEntries}
              onCutEntries={handleCutEntries}
              onPasteEntries={handlePasteEntries}
              onDropPaths={handleDropPaths}
              isCut={
                clipboardEntry?.mode === "cut" &&
                clipboardEntry.paths.includes(row.path)
              }
            />
          );
        }
        case "pending":
          return (
            <PendingRow
              depth={row.depth}
              kind={row.pendingKind}
              onCommit={tree.commitCreate}
              onCancel={tree.cancelCreate}
            />
          );
        case "status":
          return (
            <StatusRow
              depth={row.depth}
              message={row.message}
              tone={row.tone}
            />
          );
      }
    };

    return (
      <div
        ref={containerRef}
        className="flex h-full flex-col outline-none"
        tabIndex={0}
        onKeyDown={handleKeyDown}
      >
        <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border/60 px-2">
          <span
            className="flex flex-1 items-center truncate text-xs font-medium text-foreground/80"
            title={rootPath}
          >
            <img
              src={folderIconUrl(basename(rootPath), false)}
              alt=""
              height={15}
              width={15}
              className="mx-1.5"
            />
            {basename(rootPath)}
          </span>

          <Button
            variant="ghost"
            size="icon"
            className="size-6 text-muted-foreground hover:text-foreground"
            onClick={() => setIsSearchOpen((v) => !v)}
            title="Search files"
            aria-label="Search files"
          >
            <HugeiconsIcon icon={Search01Icon} size={13} strokeWidth={2} />
          </Button>

          <Button
            variant="ghost"
            size="icon"
            className="size-6 text-muted-foreground hover:text-foreground"
            onClick={() => tree.beginCreate(getCreateParent(), "file")}
            title="New file"
          >
            <HugeiconsIcon icon={FileAddIcon} size={13} strokeWidth={2} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6 text-muted-foreground hover:text-foreground"
            onClick={() => tree.beginCreate(getCreateParent(), "dir")}
            title="New folder"
          >
            <HugeiconsIcon icon={FolderAddIcon} size={13} strokeWidth={2} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6 text-muted-foreground hover:text-foreground"
            onClick={() => tree.refresh(rootPath)}
            title="Refresh"
          >
            <HugeiconsIcon icon={Refresh01Icon} size={12} strokeWidth={2} />
          </Button>
          {tree.expanded.size > 0 && (
            <Button
              variant="ghost"
              size="icon"
              className="size-6 text-muted-foreground hover:text-foreground"
              onClick={tree.collapseAll}
              title="Collapse folders"
              data-explorer-collapse-all
            >
              <HugeiconsIcon icon={CollapseIcon} size={12} strokeWidth={2} />
            </Button>
          )}
        </div>

        <ExplorerSearch
          ref={searchRef}
          rootPath={rootPath}
          onOpenFile={onOpenFile}
          open={isSearchOpen}
          onRequestClose={() => setIsSearchOpen(false)}
          onActiveChange={setIsSearchActive}
          onRevealInTerminal={onRevealInTerminal}
          onOpenInSourceControl={onOpenInSourceControl}
          onOpenGitHistory={onOpenGitHistory}
          onAttachToAgent={onAttachToAgent}
        />

        {!isSearchActive ? (
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div
                ref={scrollRef}
                data-explorer-drop=""
                onDragOver={(e) => {
                  if (!dragHasFsPaths(e.dataTransfer)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                }}
                onDrop={(e) => {
                  if (!dragHasFsPaths(e.dataTransfer) || !rootPath) return;
                  e.preventDefault();
                  const paths = readFsPaths(e.dataTransfer);
                  if (paths.length) void handleDropPaths(rootPath, paths);
                }}
                className={cn(
                  "min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]",
                  fileDrop.externalTargetDir != null &&
                    "rounded-sm ring-1 ring-inset ring-primary/50",
                )}
              >
                {pendingAtRoot ? (
                  <div
                    className="flex h-6 w-full min-w-0 items-center gap-2 px-1.5 text-[13px]"
                    style={{ paddingLeft: 6 }}
                  >
                    <span className="size-3.5 shrink-0" />
                    <img
                      src={
                        pendingAtRoot.kind === "dir"
                          ? folderIconUrl("", false)
                          : fileIconUrl("untitled")
                      }
                      alt=""
                      className="size-4 shrink-0 opacity-70"
                    />
                    <InlineInput
                      initial=""
                      placeholder={
                        pendingAtRoot.kind === "dir" ? "New folder" : "New file"
                      }
                      onCommit={tree.commitCreate}
                      onCancel={tree.cancelCreate}
                    />
                  </div>
                ) : null}
                {root?.status === "loading" && (
                  <div className="px-3 py-2 text-[11px] text-muted-foreground">
                    Loading…
                  </div>
                )}
                {root?.status === "error" && (
                  <div className="px-3 py-2 text-[11px] text-destructive">
                    {root.message}
                  </div>
                )}
                {root?.status === "loaded" ? (
                  <div
                    style={{
                      height: virtualizer.getTotalSize(),
                      position: "relative",
                      width: "100%",
                    }}
                  >
                    {virtualizer.getVirtualItems().map((virtualRow) => {
                      const row = rows[virtualRow.index];
                      if (!row) return null;
                      return (
                        <div
                          key={virtualRow.key}
                          data-virtual-row-index={virtualRow.index}
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            width: "100%",
                            height: virtualRow.size,
                            transform: `translateY(${virtualRow.start}px)`,
                          }}
                        >
                          {renderRow(row)}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent
              className={COMPACT_CONTENT}
              onCloseAutoFocus={(e) => {
                if (tree.renaming || tree.pendingCreate) e.preventDefault();
              }}
            >
              {onRevealInTerminal && (
                <ContextMenuItem
                  className={COMPACT_ITEM}
                  onSelect={() => onRevealInTerminal(rootPath)}
                >
                  Open in Terminal
                </ContextMenuItem>
              )}
              {onOpenInSourceControl && (
                <ContextMenuItem
                  className={COMPACT_ITEM}
                  onSelect={() => onOpenInSourceControl(rootPath)}
                >
                  Open in Source Control
                </ContextMenuItem>
              )}
              {onOpenGitHistory && (
                <ContextMenuItem
                  className={COMPACT_ITEM}
                  onSelect={() => onOpenGitHistory(rootPath)}
                >
                  Open Git History
                </ContextMenuItem>
              )}
              <ContextMenuItem
                className={COMPACT_ITEM}
                onSelect={() => void revealInFinder(rootPath)}
              >
                {REVEAL_LABEL}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                className={COMPACT_ITEM}
                onSelect={() => tree.beginCreate(rootPath, "file")}
              >
                New File
              </ContextMenuItem>
              <ContextMenuItem
                className={COMPACT_ITEM}
                onSelect={() => tree.beginCreate(rootPath, "dir")}
              >
                New Folder
              </ContextMenuItem>
              <ContextMenuItem
                className={COMPACT_ITEM}
                onSelect={() => handlePasteEntries(rootPath)}
              >
                Paste
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                className={COMPACT_ITEM}
                onSelect={() => void copyToClipboard(rootPath)}
              >
                Copy Path
              </ContextMenuItem>
              <ContextMenuItem
                className={COMPACT_ITEM}
                onSelect={() => tree.refresh(rootPath)}
              >
                Refresh
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        ) : null}
      </div>
    );
  },
);
