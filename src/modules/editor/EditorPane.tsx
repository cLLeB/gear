import { httpGutter } from "@/modules/http/httpGutter";
import { redo, undo } from "@codemirror/commands";
import {
  findNext,
  findPrevious,
  replaceNext,
  replaceAll,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import { keymap, EditorView } from "@codemirror/view";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { useTheme } from "@/modules/theme/ThemeProvider";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useEditorViewState } from "./lib/useEditorViewState";
import { EDITOR_THEME_EXT, resolveEditorTheme } from "./lib/themes";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useCallback,
} from "react";
import { Prec } from "@codemirror/state";
import { vim } from "@replit/codemirror-vim";
import {
  aiDiffCompartment,
  buildSharedExtensions,
  diagnosticsCompartment,
  indentCompartment,
  indentExtension,
  languageCompartment,
  lspCompartment,
  vimCompartment,
  wordWrapExtension,
  wrapCompartment,
} from "./lib/extensions";
import { gearLinter } from "@/modules/diagnostics/codemirror";
import { aiFixActions } from "@/modules/ai/inline/aiFix";
import { languageFromExtension } from "@/lib/toolkit/languageFromExtension";
import { detectIndentUnit } from "./lib/indent";
import { type EditorConfigProps, indentUnitFor, onSaveEdits } from "./lib/editorConfig";
import { loadEditorConfig } from "./lib/loadEditorConfig";
import type { Eol } from "./lib/eol";

const LF = String.fromCharCode(10) as Eol;
const CRLF = String.fromCharCode(13, 10) as Eol;
import { lspFormatDocument, useLspExtension } from "@/modules/lsp";
import { toast } from "sonner";
import { blameGutter } from "./lib/blameGutter";
import { toggleBlameOnView } from "./lib/blameToggle";
import {
  applyFormattedContent,
  readFileText,
  resolveFormatter,
  runExternalFormatter,
} from "./lib/externalFormat";
import { convertFileSrc } from "@tauri-apps/api/core";
import { initVimGlobals, vimHandlersExtension } from "./lib/vim";

initVimGlobals();
import { resolveLanguage } from "./lib/languageResolver";
import { clearActiveEditor, noteDocChanged, registerEditorView, setActiveEditor, unregisterEditorView } from "./lib/activeEditor";
import { codeActionsKeymap } from "./lib/codeActions";
import { quickFixes } from "./lib/quickFix";
import { snippets } from "./lib/snippets/library";
import { serverDiagnostics } from "@/modules/diagnostics/serverDiagnostics";
import { problemsInEditor } from "@/modules/problems/editor";
import { renameSymbolLocal, textToolsKeymap, toggleMarkdownWrap } from "./lib/textTools/commands";
import { colorSwatches } from "./lib/colorSwatches";
import { todoHighlight } from "./lib/todoHighlight";
import { errorLens } from "./lib/errorLens";
import { suspiciousChars } from "./lib/suspiciousChars";
import { recordClip } from "@/modules/clipboard/history";
import { offsetInLine } from "./lib/offsetInLine";
import { indentRainbow, rainbowBrackets, refreshAidsOnSettingChange, stickyScroll } from "./lib/visualAids";
import { macroRecorder } from "@/modules/macros/recorder";
import { minimap } from "./lib/minimap";
import { navigationTracker } from "./lib/navHistory";
import { fileLockFilter } from "./lib/fileLock";
import { debugGutter } from "@/modules/debug/debugGutter";
import { testGutter } from "@/modules/testing/testGutter";
import { editorGuides } from "./lib/editorGuides";
import { conflictLens } from "./lib/conflictLens";
import { gitGutter } from "./lib/gitGutter";
import { aiEditsView } from "@/modules/ai/inline/aiEditsView";
import { runProblems } from "@/modules/run/lib/runProblems";
import { bookmarks, bookmarksKeymap, restoredBookmarks, setBookmarksEffect } from "./lib/bookmarks";
import { FORCE_READ_LIMIT, useDocument } from "./lib/useDocument";
import { MediaPreview } from "./MediaPreview";
import {
  inlineCompletion,
  triggerInlineCompletion,
} from "./lib/autocomplete/inlineExtension";
import { nextEdit } from "./lib/autocomplete/nextEdit";
import { linkedTags } from "./lib/linkedTags";
import { cn } from "@/lib/utils";
import { excerpts } from "@/modules/multi/excerpts";
import type { Span } from "@/modules/multi/model";
import { isImagePath } from "./lib/imageDiff";
import { sameFile } from "./lib/sameFile";
import { getKey } from "@/modules/ai/lib/keyring";
import { onKeysChanged } from "@/modules/settings/store";

/** Lets other panes follow the text as it changes (the Markdown page). */
const docSignal = EditorView.updateListener.of((u) => {
  if (u.docChanged) noteDocChanged(u.view);
});

const ACTIVE_CHROME = [stickyScroll(), minimap()];

export type EditorSearchFlags = {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
};

export type EditorPaneHandle = {
  setQuery: (q: string, flags?: EditorSearchFlags) => void;
  findNext: () => void;
  findPrevious: () => void;
  clearQuery: () => void;
  focus: () => void;
  getSelection: () => string | null;
  getPath: () => string;
  /** Re-read the file from disk. Skips silently if the buffer is dirty. */
  reload: () => boolean;
  /** Move the cursor to a 1-based line and center it, once content is ready. */
  gotoLine: (line: number, options?: { focus?: boolean; column?: number }) => void;
  /** Apply CodeMirror's undo/redo commands. */
  undo: () => void;
  redo: () => void;
  /** Open the inline find & replace panel. */
  openFindReplace: () => void;
  /** Show or hide the git blame gutter for this file. */
  toggleBlame: () => void;
  /** Write the buffer to disk, honouring format-on-save. No-op when clean. */
  save: () => Promise<void>;
};

type Props = {
  path: string;
  languageOverride?: string;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved?: () => void;
  onClose?: () => void;
  /** False while the tab is in the background or the window is hidden; video and audio pause and hide. */
  mediaActive?: boolean;
  /** Shows only these lines, as tall as they are; for a list of pieces from several files. */
  spans?: readonly Span[];
};

// Only formats the WebView2 (Chromium) engine can actually decode — so we never
// show a broken preview. TIFF/HEIC images and MKV/AVI video are intentionally
// excluded (the engine can't render them).
const VIDEO_EXTS = new Set(["mp4", "webm", "ogv", "mov", "m4v"]);
const AUDIO_EXTS = new Set([
  "mp3", "wav", "flac", "aac", "m4a", "ogg", "oga", "opus", "weba",
]);

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const EditorPane = forwardRef<EditorPaneHandle, Props>(
  function EditorPane(
    { path, languageOverride, onDirtyChange, onSaved, onClose, mediaActive = true, spans },
    ref,
  ) {
    const { doc, isDirty, onChange, save, reload, openAnyway, adoptDiskText, setEol } =
      useDocument({
        path,
        onDirtyChange,
      });
    const reloadRef = useRef(reload);
    reloadRef.current = reload;
    const cmRef = useRef<ReactCodeMirrorRef>(null);
    const [findReplaceOpen, setFindReplaceOpen] = useState(false);
    const [findQuery, setFindQuery] = useState("");
    const [replaceQuery, setReplaceQuery] = useState("");
    const findInputRef = useRef<HTMLInputElement>(null);
    const editorThemeId = usePreferencesStore((s) => s.editorTheme);
    const { resolvedMode } = useTheme();
    const vimMode = usePreferencesStore((s) => s.vimMode);
    const wordWrapColumn = usePreferencesStore((s) =>
      s.wordWrap ? s.wordWrapColumn : null,
    );
    const languageRef = useRef<string | null>(null);
    // Analyzable language id (e.g. "javascript") for the in-process code toolkit.
    const analyzableLangRef = useRef<string>("plaintext");
    const apiKeyRef = useRef<string | null>(null);

    useEffect(() => {
      let cancelled = false;
      const refresh = async () => {
        const provider = usePreferencesStore.getState().autocompleteProvider;
        if (
          provider === "lmstudio" ||
          provider === "mlx" ||
          provider === "ollama"
        ) {
          apiKeyRef.current = null;
          return;
        }
        const k = await getKey(provider);
        if (!cancelled) apiKeyRef.current = k;
      };
      void refresh();
      let unlistenKeys: (() => void) | undefined;
      void onKeysChanged(() => void refresh()).then((un) => {
        if (cancelled) un();
        else unlistenKeys = un;
      });
      const unsubPrefs = usePreferencesStore.subscribe((state, prev) => {
        if (state.autocompleteProvider !== prev.autocompleteProvider) {
          void refresh();
        }
      });
      return () => {
        cancelled = true;
        unlistenKeys?.();
        unsubPrefs();
      };
    }, []);
    const themeExt = EDITOR_THEME_EXT[resolveEditorTheme(editorThemeId, resolvedMode)] ?? EDITOR_THEME_EXT.atomone;

    // Stabilize save + onSaved via refs so the extensions array never changes
    // identity — a new identity makes @uiw/react-codemirror reconfigure the
    // whole state, wiping the language compartment.
    const saveRef = useRef(save);
    saveRef.current = save;
    const onSavedRef = useRef(onSaved);
    onSavedRef.current = onSaved;
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    const adoptDiskTextRef = useRef(adoptDiskText);
    adoptDiskTextRef.current = adoptDiskText;

    const pathRef = useRef(path);
    pathRef.current = path;
    const spansRef = useRef(spans);

    // A goto/focus can arrive before the document has loaded (opening a file
    // and jumping to a line is one action), so both are parked and replayed
    // once `doc.status` reaches "ready".
    const pendingLineRef = useRef<{ line: number; column?: number; focus: boolean } | null>(
      null,
    );
    const pendingFocusRef = useRef(false);
    const statusRef = useRef(doc.status);
    statusRef.current = doc.status;
    // What the editor should be showing once loaded; a jump waits for it to arrive in the view.
    const loadedLengthRef = useRef(0);
    loadedLengthRef.current = doc.status === "ready" ? doc.content.length : 0;
    const gotoRetriesRef = useRef(0);

    // CodeMirror can still be laying out on the frame the doc becomes ready;
    // focusing then is dropped, so wait one frame and re-check the same view.
    const focusWhenRendered = useCallback((view: EditorView) => {
      requestAnimationFrame(() => {
        if (cmRef.current?.view === view) view.focus();
      });
    }, []);

    const applyPendingGoto = useCallback(() => {
      const view = cmRef.current?.view;
      const pending = pendingLineRef.current;
      if (pending == null || statusRef.current !== "ready") return;
      // A file that was just opened is "ready" a moment before the view exists and its text reaches it.
      // Jumping now would land on an empty document and be wiped when the text arrives, so try again shortly.
      const waiting = !view || (view.state.doc.length === 0 && loadedLengthRef.current > 0);
      if (waiting && gotoRetriesRef.current < 120) {
        gotoRetriesRef.current += 1;
        requestAnimationFrame(() => applyPendingGotoRef.current());
        return;
      }
      gotoRetriesRef.current = 0;
      if (!view) return;
      const target = Math.max(1, Math.min(pending.line, view.state.doc.lines));
      const at = offsetInLine(view.state.doc.line(target), pending.column);
      view.dispatch({
        selection: { anchor: at },
        effects: EditorView.scrollIntoView(at, { y: "center" }),
      });
      if (pending.focus) focusWhenRendered(view);
      pendingLineRef.current = null;
    }, [focusWhenRendered]);
    const applyPendingGotoRef = useRef(applyPendingGoto);
    applyPendingGotoRef.current = applyPendingGoto;

    // Restores the cursor/scroll offset a restored tab was last left at. An
    // explicit goto (opening a file at a line) is the stronger intent, so the
    // remembered position only applies when none is pending.
    const getPathForViewState = useCallback(() => pathRef.current, []);
    const { extension: viewStateExtension, restore: restoreViewState } =
      useEditorViewState(getPathForViewState);

    const applyRememberedPosition = useCallback(() => {
      const view = cmRef.current?.view;
      if (!view || spansRef.current || pendingLineRef.current != null) return;
      void restoreViewState(view);
    }, [restoreViewState]);

    const applyPendingFocus = useCallback(() => {
      const view = cmRef.current?.view;
      if (!view || !pendingFocusRef.current || statusRef.current !== "ready")
        return;
      pendingFocusRef.current = false;
      focusWhenRendered(view);
    }, [focusWhenRendered]);

    useEffect(() => {
      if (doc.status !== "ready") return;
      applyRememberedPosition();
      applyPendingGoto();
      applyPendingFocus();
    }, [
      doc.status,
      applyPendingFocus,
      applyPendingGoto,
      applyRememberedPosition,
    ]);

    // .editorconfig for this file: indentation now, whitespace and endings on save.
    const editorConfigRef = useRef<EditorConfigProps>({});

    // Save, honoring format-on-save: LSP formatters run in-buffer before the
    // write; external CLI formatters run after (they rewrite the file on disk),
    // then the result is read back and adopted without a dirty flash.
    const performSave = useCallback(async () => {
      const view = cmRef.current?.view;
      if (view) {
        const edits = onSaveEdits(view.state.doc.toString(), editorConfigRef.current);
        if (edits.length) view.dispatch({ changes: edits });
      }
      const prefs = usePreferencesStore.getState();
      const formatter = resolveFormatter(languageRef.current, prefs);
      if (prefs.editorFormatOnSave && formatter === "lsp" && view) {
        try {
          await lspFormatDocument(view);
        } catch (e) {
          toast.error("Language server format failed", {
            description: String(e),
          });
        }
      }
      // Snapshot: edits typed during the formatter round-trip must not be
      // clobbered by the disk read-back.
      const docAtSave = view?.state.doc;
      const saved = await saveRef.current();
      if (!saved) return;
      if (prefs.editorFormatOnSave && formatter !== "lsp") {
        const error = await runExternalFormatter(
          formatter,
          pathRef.current,
          prefs.editorCustomFormatCommand,
        );
        if (error) {
          toast.error(`${formatter} format failed`, { description: error });
        } else {
          const readBack = await readFileText(pathRef.current);
          if (readBack !== null && view && view.state.doc === docAtSave) {
            applyFormattedContent(
              view,
              adoptDiskTextRef.current(readBack.text, readBack.mtime),
            );
          }
        }
      }
      onSavedRef.current?.();
      window.dispatchEvent(new CustomEvent("gear:file-saved", { detail: { path: pathRef.current } }));
    }, []);
    const performSaveRef = useRef(performSave);
    performSaveRef.current = performSave;

    // LSP: presets key languages by file extension; enable once the doc is ready.
    const langId = useMemo(
      () => languageOverride ?? (path.split(".").pop()?.toLowerCase() ?? null),
      [path, languageOverride],
    );
    const lspExt = useLspExtension(path, langId, doc.status === "ready");

    const completionContext = useMemo(
      () => ({
        getPrefs: () => {
          const s = usePreferencesStore.getState();
          const p = s.autocompleteProvider;
          const modelId =
            p === "lmstudio"
              ? s.lmstudioModelId
              : p === "mlx"
                ? s.mlxModelId
                : p === "ollama"
                  ? s.ollamaModelId
                  : p === "openai-compatible"
                    ? s.openaiCompatibleModelId
                    : p === "openrouter"
                      ? s.openrouterModelId
                      : s.autocompleteModelId;
          return {
            enabled: s.autocompleteEnabled,
            trigger: s.autocompleteTrigger,
            provider: p,
            modelId,
            apiKey: apiKeyRef.current,
            lmstudioBaseURL: s.lmstudioBaseURL,
            mlxBaseURL: s.mlxBaseURL,
            ollamaBaseURL: s.ollamaBaseURL,
            openaiCompatibleBaseURL: s.openaiCompatibleBaseURL,
          };
        },
        getPath: () => pathRef.current,
        getLanguage: () => languageRef.current,
      }),
      [],
    );
    const extensions = useMemo(
      () => [
        docSignal,
        // basicSetup is added before user extensions by @uiw/react-codemirror,
        // so we must elevate vim's precedence to win the keymap.
        vimCompartment.of(
          usePreferencesStore.getState().vimMode ? Prec.highest(vim()) : [],
        ),
        vimHandlersExtension(() => ({
          save: () => {
            void performSaveRef.current();
          },
          close: () => onCloseRef.current?.(),
        })),
        ...buildSharedExtensions(),
        blameGutter(),
        languageCompartment.of([]),
        lspCompartment.of([]),
        aiDiffCompartment.of([]),
        aiFixActions,
        quickFixes,
        snippets(() => pathRef.current, () => analyzableLangRef.current),
        serverDiagnostics,
        problemsInEditor(() => pathRef.current),
        inlineCompletion(completionContext),
        nextEdit(completionContext),
        // Track the last-focused editor so the command palette can act on it.
        EditorView.domEventHandlers({
          focus: (_event, view) => {
            setActiveEditor(view, analyzableLangRef.current, pathRef.current);
            return false;
          },
          // Feed clipboard history with what the editor copies (all ranges).
          copy: (_event, view) => {
            recordClip(view.state.selection.ranges.filter((r) => !r.empty).map((r) => view.state.sliceDoc(r.from, r.to)).join("\n"));
            return false;
          },
          cut: (_event, view) => {
            recordClip(view.state.selection.ranges.filter((r) => !r.empty).map((r) => view.state.sliceDoc(r.from, r.to)).join("\n"));
            return false;
          },
        }),
        // Semantic selection expand/shrink (Shift+Alt+Arrow), from the toolkit.
        keymap.of(codeActionsKeymap(() => analyzableLangRef.current)),
        keymap.of(textToolsKeymap(() => analyzableLangRef.current)),
        // Markdown formatting keys only in Markdown files.
        keymap.of([
          {
            key: "Mod-b",
            run: (v) => (/\.(md|markdown|mdx)$/i.test(pathRef.current) ? toggleMarkdownWrap("**")(v) : false),
          },
          {
            key: "Mod-i",
            run: (v) => (/\.(md|markdown|mdx)$/i.test(pathRef.current) ? toggleMarkdownWrap("_")(v) : false),
          },
        ]),
        // Fallback rename when no language server claims F2 (LSP keymaps
        // are registered at normal precedence and win).
        Prec.low(
          keymap.of([
            {
              key: "F2",
              preventDefault: true,
              run: (v) => {
                void renameSymbolLocal(v, analyzableLangRef.current);
                return true;
              },
            },
          ]),
        ),
        linkedTags(),
        colorSwatches(),
        todoHighlight(),
        errorLens(),
        suspiciousChars(),
        rainbowBrackets(() => analyzableLangRef.current),
        indentRainbow(),
        refreshAidsOnSettingChange(),
        macroRecorder(),
        spans ? excerpts(spans) : ACTIVE_CHROME,
        navigationTracker(() => pathRef.current),
        fileLockFilter(() => pathRef.current),
        editorGuides(),
        conflictLens(),
        debugGutter(() => pathRef.current),
        testGutter(() => pathRef.current),
        httpGutter(() => pathRef.current),
        gitGutter(() => pathRef.current),
        aiEditsView(() => pathRef.current),
        runProblems(() => pathRef.current),
        bookmarks(() => pathRef.current),
        keymap.of(bookmarksKeymap()),
        keymap.of([
          {
            key: "Mod-s",
            preventDefault: true,
            run: () => {
              void performSaveRef.current();
              return true;
            },
          },
          {
            // Manual AI autocomplete trigger (VS Code's Alt+\\ convention),
            // used when the trigger mode is "manual".
            key: "Alt-\\",
            preventDefault: true,
            run: (view) => triggerInlineCompletion(view),
          },
        ]),
        sameFile,
        spans ? [] : viewStateExtension,
      ],
      // `viewStateExtension` is stable and `spans` only counts at first, so this memo still runs once.
      // biome-ignore lint/correctness/useExhaustiveDependencies(spans): a new array must not rebuild the editor
      [viewStateExtension],
    );

    useEffect(() => {
      const view = cmRef.current?.view;
      if (!view) return;
      view.dispatch({
        effects: vimCompartment.reconfigure(
          vimMode ? Prec.highest(vim()) : [],
        ),
      });
    }, [vimMode]);

    useEffect(() => {
      const view = cmRef.current?.view;
      if (!view) return;
      view.dispatch({
        effects: wrapCompartment.reconfigure(wordWrapExtension(wordWrapColumn)),
      });
    }, [wordWrapColumn]);

    useEffect(() => {
      let cancelled = false;
      // A manual override resolves against a synthetic filename so the language
      // is picked by the chosen extension instead of the file's real one.
      const resolveTarget = languageOverride ? `_.${languageOverride}` : path;
      languageRef.current =
        languageOverride ?? (path.split(".").pop()?.toLowerCase() ?? null);
      // In-process diagnostics keyed by the resolved language id. Enabled
      // immediately (no dynamic import needed) so error underlines appear even
      // before the syntax grammar finishes loading.
      const diagLanguageId = languageFromExtension(resolveTarget);
      analyzableLangRef.current = diagLanguageId;
      const diagView = cmRef.current?.view;
      if (diagView && !spansRef.current) setActiveEditor(diagView, diagLanguageId, pathRef.current);
      if (diagView) {
        diagView.dispatch({
          effects: diagnosticsCompartment.reconfigure(gearLinter(diagLanguageId)),
        });
      }
      resolveLanguage(resolveTarget).then((ext) => {
        if (cancelled) return;
        const view = cmRef.current?.view;
        if (!view) return;
        view.dispatch({
          effects: languageCompartment.reconfigure(ext ?? []),
        });
      });
      return () => {
        cancelled = true;
      };
    }, [path, doc.status, languageOverride]);

    // Match the file's own indentation (tabs vs N spaces) once it loads, so
    // edits don't fight the existing style.
    const readyContent = doc.status === "ready" ? doc.content : null;
    useEffect(() => {
      if (readyContent === null) return;
      const view = cmRef.current?.view;
      if (!view) return;
      view.dispatch({
        effects: indentCompartment.reconfigure(
          indentExtension(detectIndentUnit(readyContent)),
        ),
      });
    }, [readyContent]);

    // .editorconfig wins over the detected indentation, and sets the endings saves write.
    useEffect(() => {
      if (readyContent === null || !path) return;
      let cancelled = false;
      void loadEditorConfig(path).then((props) => {
        if (cancelled) return;
        editorConfigRef.current = props;
        const unit = indentUnitFor(props);
        const view = cmRef.current?.view;
        if (unit && view) view.dispatch({ effects: indentCompartment.reconfigure(indentExtension(unit)) });
        if (props.end_of_line === "lf") setEol(LF);
        else if (props.end_of_line === "crlf") setEol(CRLF);
      });
      return () => {
        cancelled = true;
      };
    }, [path, readyContent, setEol]);

    // Restore this file's bookmarks once per path, after its content loads.
    const bookmarksRestoredFor = useRef<string | null>(null);
    useEffect(() => {
      if (readyContent === null || bookmarksRestoredFor.current === path) return;
      const view = cmRef.current?.view;
      if (!view) return;
      bookmarksRestoredFor.current = path;
      const positions = restoredBookmarks(path, view.state);
      if (positions.length > 0) view.dispatch({ effects: setBookmarksEffect.of(positions) });
    }, [readyContent, path]);

    // Swap the LSP extension in/out as activation and readiness change.
    useEffect(() => {
      const view = cmRef.current?.view;
      if (!view) return;
      view.dispatch({
        effects: lspCompartment.reconfigure(lspExt ?? []),
      });
    }, [lspExt]);

    // Forget this editor from the active-editor registry when it unmounts.
    useEffect(() => {
      return () => {
        const view = cmRef.current?.view;
        if (view) {
          clearActiveEditor(view);
          unregisterEditorView(view);
        }
      };
    }, []);

    const applySearchQuery = useCallback((search: string, replace: string) => {
      const view = cmRef.current?.view;
      if (!view) return;
      view.dispatch({
        effects: setSearchQuery.of(
          new SearchQuery({ search, replace, caseSensitive: false }),
        ),
      });
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        setQuery: (q: string, flags?: EditorSearchFlags) => {
          const view = cmRef.current?.view;
          if (!view) return;
          view.dispatch({
            effects: setSearchQuery.of(
              new SearchQuery({
                search: q,
                caseSensitive: flags?.caseSensitive ?? false,
                wholeWord: flags?.wholeWord ?? false,
                regexp: flags?.regex ?? false,
              }),
            ),
          });
          if (q) findNext(view);
        },
        findNext: () => {
          const view = cmRef.current?.view;
          if (view) findNext(view);
        },
        findPrevious: () => {
          const view = cmRef.current?.view;
          if (view) findPrevious(view);
        },
        clearQuery: () => {
          const view = cmRef.current?.view;
          if (!view) return;
          view.dispatch({
            effects: setSearchQuery.of(new SearchQuery({ search: "" })),
          });
        },
        focus: () => {
          pendingFocusRef.current = true;
          applyPendingFocus();
        },
        getSelection: () => {
          const view = cmRef.current?.view;
          if (!view) return null;
          const { from, to } = view.state.selection.main;
          if (from === to) return null;
          return view.state.sliceDoc(from, to);
        },
        getPath: () => path,
        reload: () =>
          reloadRef.current((text) => {
            const view = cmRef.current?.view;
            if (!view) return false;
            applyFormattedContent(view, text);
            return true;
          }),
        gotoLine: (line: number, options) => {
          pendingLineRef.current = { line, column: options?.column, focus: options?.focus ?? true };
          applyPendingGoto();
        },
        undo: () => {
          const view = cmRef.current?.view;
          if (view) undo(view);
        },
        redo: () => {
          const view = cmRef.current?.view;
          if (view) redo(view);
        },
        toggleBlame: () => {
          const view = cmRef.current?.view;
          if (view) void toggleBlameOnView(view, pathRef.current);
        },
        openFindReplace: () => {
          setFindReplaceOpen(true);
          window.setTimeout(() => findInputRef.current?.focus(), 0);
        },
        save: () => performSaveRef.current(),
      }),
      [path, applyPendingFocus, applyPendingGoto],
    );

    if (doc.status === "loading") {
      return (
        <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
          Loading…
        </div>
      );
    }
    if (doc.status === "error") {
      return (
        <div className="flex h-full items-center justify-center px-6 text-center text-xs text-destructive">
          {doc.message}
        </div>
      );
    }

    // Media preview by extension — independent of how the reader classified the
    // file, so it works whether the file comes back binary, too-large, or text.
    const mediaExt = path.split(".").pop()?.toLowerCase() ?? "";
    const isImage = isImagePath(path);
    const isVideo = VIDEO_EXTS.has(mediaExt);
    const isAudio = AUDIO_EXTS.has(mediaExt);
    const isPdf = mediaExt === "pdf";
    if (isImage || isVideo || isAudio || isPdf) {
      const assetUrl = convertFileSrc(path);
      const name = path.split(/[\\/]/).pop();
      return (
        <div className="flex h-full min-h-0 flex-col items-center justify-center overflow-auto bg-background p-4">
          {isImage && (
            <img
              src={assetUrl}
              loading="lazy"
              decoding="async"
              className="max-h-full max-w-full rounded-md border border-border object-contain shadow-sm"
              alt={name}
            />
          )}
          {isVideo && <MediaPreview kind="video" src={assetUrl} active={mediaActive} />}
          {isAudio && <MediaPreview kind="audio" src={assetUrl} active={mediaActive} />}
          {isPdf && (
            <iframe src={assetUrl} className="h-full w-full border-none" title={name} />
          )}
        </div>
      );
    }

    if (doc.status === "binary") {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
          <div className="text-sm text-foreground">Binary file</div>
          <div className="text-xs text-muted-foreground">
            {formatBytes(doc.size)} · preview not supported
          </div>
        </div>
      );
    }
    if (doc.status === "toolarge") {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
          <div className="text-sm text-foreground">File too large</div>
          <div className="text-xs text-muted-foreground">
            {formatBytes(doc.size)} exceeds the {formatBytes(doc.limit)} limit.
          </div>
          {doc.size <= FORCE_READ_LIMIT && (
            <button
              type="button"
              onClick={openAnyway}
              className="mt-1 rounded-md border border-border px-2.5 py-1 text-xs text-foreground/85 hover:bg-accent"
            >
              Open anyway
            </button>
          )}
        </div>
      );
    }

    return (
      <div className={cn("flex flex-col zoom-exempt", !spans && "h-full min-h-0")}>
        <CodeMirror
          ref={cmRef}
          value={doc.content}
          onChange={onChange}
          // The language effect usually runs while the file is still loading,
          // before this view exists, so attach the in-process linter here too.
          onCreateEditor={(view) => {
            if (pathRef.current) registerEditorView(pathRef.current, view, { isDirty, save: () => performSaveRef.current() });
            view.dispatch({
              effects: diagnosticsCompartment.reconfigure(gearLinter(analyzableLangRef.current)),
            });
          }}
          theme={themeExt}
          extensions={extensions}
          height={spans ? "auto" : "100%"}
          className={spans ? undefined : "flex-1 min-h-0 overflow-hidden"}
          basicSetup={{
            lineNumbers: true,
            highlightActiveLineGutter: true,
            foldGutter: true,
            bracketMatching: true,
            closeBrackets: true,
            autocompletion: true,
            highlightActiveLine: true,
            highlightSelectionMatches: true,
            searchKeymap: true,
          }}
        />
        {findReplaceOpen && (
          <div className="flex shrink-0 flex-col gap-1 border-t border-border/60 bg-card p-2">
            <div className="flex items-center gap-1.5">
              <input
                ref={findInputRef}
                type="text"
                placeholder="Find"
                value={findQuery}
                onChange={(e) => {
                  setFindQuery(e.target.value);
                  applySearchQuery(e.target.value, replaceQuery);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const view = cmRef.current?.view;
                    if (view) (e.shiftKey ? findPrevious : findNext)(view);
                  }
                  if (e.key === "Escape") {
                    setFindReplaceOpen(false);
                    cmRef.current?.view?.focus();
                  }
                }}
                className="h-7 w-48 rounded border border-border bg-background px-2 text-[12px] outline-none focus:border-foreground/40"
              />
              <button
                type="button"
                title="Previous (Shift+Enter)"
                onClick={() => { const v = cmRef.current?.view; if (v) findPrevious(v); }}
                className="rounded px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                ↑
              </button>
              <button
                type="button"
                title="Next (Enter)"
                onClick={() => { const v = cmRef.current?.view; if (v) findNext(v); }}
                className="rounded px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                ↓
              </button>
              <span className="flex-1" />
              <button
                type="button"
                onClick={() => {
                  setFindReplaceOpen(false);
                  applySearchQuery("", "");
                  cmRef.current?.view?.focus();
                }}
                className="rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                ✕
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                placeholder="Replace"
                value={replaceQuery}
                onChange={(e) => {
                  setReplaceQuery(e.target.value);
                  applySearchQuery(findQuery, e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setFindReplaceOpen(false);
                    cmRef.current?.view?.focus();
                  }
                }}
                className="h-7 w-48 rounded border border-border bg-background px-2 text-[12px] outline-none focus:border-foreground/40"
              />
              <button
                type="button"
                onClick={() => { const v = cmRef.current?.view; if (v) replaceNext(v); }}
                className="rounded px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                Replace
              </button>
              <button
                type="button"
                onClick={() => { const v = cmRef.current?.view; if (v) replaceAll(v); }}
                className="rounded px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                All
              </button>
            </div>
          </div>
        )}
      </div>
    );
  },
);
