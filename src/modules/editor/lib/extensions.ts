import { detectMonoFontFamily } from "@/lib/fonts";
import { chromeTheme } from "./chromeTheme";
import { codeFolding, indentUnit } from "@codemirror/language";
import { lintGutter } from "@codemirror/lint";
import { search } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, rectangularSelection, crosshairCursor } from "@codemirror/view";

// Compartments allow runtime reconfiguration without rebuilding state.
export const languageCompartment = new Compartment();
export const readOnlyCompartment = new Compartment();
export const wrapCompartment = new Compartment();
export const vimCompartment = new Compartment();
export const lspCompartment = new Compartment();
export const indentCompartment = new Compartment();
// Built-in, in-process diagnostics (bracket/JSON/lexical/etc.) reconfigured per
// file by its language id. Complements LSP diagnostics when no server is running.
export const diagnosticsCompartment = new Compartment();
/** The inline diff shown while reviewing an AI edit (empty otherwise). */
export const aiDiffCompartment = new Compartment();

/** Indent config from a unit string ("\t" or N spaces). */
export function indentExtension(unit: string): Extension {
  return [
    indentUnit.of(unit),
    EditorState.tabSize.of(unit === "\t" ? 4 : unit.length),
  ];
}

export const DEFAULT_INDENT: Extension = indentExtension("  ");

const WORD_WRAP_COLUMN_VAR = "--gear-editor-wrap-column";
// Module-level so reconfiguring the column reuses the same theme instance and
// CodeMirror doesn't tear down and re-add the stylesheet on every change.
const WORD_WRAP_COLUMN_THEME = EditorView.theme({
  ".cm-content.cm-lineWrapping": {
    maxWidth: `var(${WORD_WRAP_COLUMN_VAR})`,
    marginLeft: "6px",
    marginRight: "2px",
  },
  ".cm-content.cm-lineWrapping .cm-line": {
    paddingLeft: "0",
    paddingRight: "0",
  },
});

/** Soft wrap at `column`, or no wrapping at all when `column` is null. The
 *  column is a max width, so a narrower editor still wraps earlier. */
export function wordWrapExtension(column: number | null): Extension {
  if (column === null) return [];
  return [
    EditorView.lineWrapping,
    WORD_WRAP_COLUMN_THEME,
    EditorView.contentAttributes.of({
      style: `${WORD_WRAP_COLUMN_VAR}: ${column}ch`,
    }),
  ];
}

// Only what basicSetup doesn't already cover, to avoid duplicate extensions.
// basicSetup gives us line numbers, fold gutter, history, indentOnInput,
// bracketMatching, closeBrackets, autocompletion, highlightActiveLine,
// highlightSelectionMatches and the search keymap.
export function buildSharedExtensions(): Extension[] {
  return [
    indentCompartment.of(DEFAULT_INDENT),
    codeFolding(),
    search({ top: true }),
    lintGutter(),
    diagnosticsCompartment.of([]),
    chromeTheme(),
    wrapCompartment.of([]),
    rectangularSelection(),
    crosshairCursor(),
    EditorView.theme({
      "&, &.cm-editor, &.cm-editor.cm-focused": {
        backgroundColor: "transparent !important",
        color: "var(--foreground)",
        outline: "none",
        padding: "8px",
      },
      ".cm-scroller": {
        fontFamily: `var(--editor-font-family, ${detectMonoFontFamily()})`,
        fontSize: "calc(var(--editor-font-size, 13px) * var(--app-zoom, 1))",
        lineHeight: "1.55",
        backgroundColor: "transparent !important",
      },
      ".cm-content": {
        caretColor: "var(--foreground)",
        backgroundColor: "transparent !important",
      },
      ".cm-gutters": {
        backgroundColor: "transparent !important",
        color: "var(--muted-foreground)",
      },
      ".cm-gutter-lint": {
        width: "0px",
      },
      ".cm-gutter": { backgroundColor: "transparent !important" },
      ".cm-lineNumbers .cm-gutterElement": {
        opacity: "0.55",
      },
      ".cm-foldGutter": { width: "10px" },
      ".cm-foldGutter .cm-gutterElement": {
        color: "var(--muted-foreground)",
        opacity: "0.5",
      },
      ".cm-activeLine": {
        borderTopRightRadius: "5px",
        borderBottomRightRadius: "5px",
        backgroundColor:
          "color-mix(in srgb, var(--foreground) 4%, transparent)",
      },
      // Same tint as the active line, from the app's tokens: editor themes ship
      // a fixed (often dark) colour here that clashes with a light app.
      ".cm-activeLineGutter": {
        backgroundColor: "color-mix(in srgb, var(--foreground) 4%, transparent) !important",
      },
      ".cm-lineNumbers .cm-activeLineGutter": {
        borderTopLeftRadius: "5px",
        borderBottomLeftRadius: "5px",
        userSelect: "none",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: "var(--foreground)",
      },
      // Vim normal-mode block cursor — translucent foreground, no rose hue.
      ".cm-fat-cursor": {
        background:
          "color-mix(in srgb, var(--foreground) 35%, transparent) !important",
        outline:
          "1px solid color-mix(in srgb, var(--foreground) 55%, transparent) !important",
        color: "var(--foreground) !important",
        borderRadius: "2px",
      },
      "&:not(.cm-focused) .cm-fat-cursor": {
        background: "transparent !important",
        outline:
          "1px solid color-mix(in srgb, var(--foreground) 35%, transparent) !important",
      },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection":
        {
          backgroundColor:
            "color-mix(in srgb, var(--foreground) 18%, transparent) !important",
        },
      ".cm-panels": {
        backgroundColor: "var(--popover)",
        color: "var(--popover-foreground)",
        borderColor: "var(--border)",
      },
    }),
  ];
}
