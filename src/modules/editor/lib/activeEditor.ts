// A registry of the most recently focused code editor. The command palette and
// other chrome live outside CodeMirror, but many actions ("Expand selection",
// "Convert to snake_case", "Find duplicate code") operate on the editor the user
// was just in. Opening the palette blurs the editor, so we deliberately track the
// *last focused* view rather than the currently focused one, and only forget it
// when that view unmounts. This lets any UI surface reach the active editor and
// its analyzable language id.

import type { EditorView } from "@codemirror/view";

export interface ActiveEditor {
  view: EditorView;
  /** Analyzable language id (e.g. "javascript"), as used by src/lib/lang. */
  languageId: string;
  /** Absolute path of the file in this editor, when known. */
  path?: string;
}

let active: ActiveEditor | null = null;

/** Record the editor the user is working in (called on focus). */
export function setActiveEditor(view: EditorView, languageId: string, path?: string): void {
  const changed = active?.path !== path || active?.languageId !== languageId;
  active = { view, languageId, path };
  if (path) noteRecentFile(path);
  if (changed && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("gear:active-editor", { detail: { path, languageId } }));
}

// Most-recently-focused files, persisted per machine for "Open recent file".
const RECENT_KEY = "gear.recentFiles";
const RECENT_MAX = 60;

function noteRecentFile(path: string): void {
  try {
    const list = recentFiles().filter((p) => p !== path);
    localStorage.setItem(RECENT_KEY, JSON.stringify([path, ...list].slice(0, RECENT_MAX)));
  } catch {
    /* storage unavailable */
  }
}

export function recentFiles(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function forgetRecentFiles(): void {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    /* ignore */
  }
}

/** Forget an editor when it unmounts, if it was the active one. */
export function clearActiveEditor(view: EditorView): void {
  if (active?.view === view) active = null;
}

/** The most recently focused editor, or null if none is available. */
export function getActiveEditor(): ActiveEditor | null {
  if (active && !active.view.dom.isConnected) {
    active = null; // the view was torn down without a clear
  }
  return active;
}

/**
 * The last-focused editor, but only while its tab is the one on screen. Background tabs stay
 * mounted and are hidden with `invisible`; a command that edits text must not reach into one of
 * those just because the tab in front (a preview, a terminal, a viewer) has no editor of its own.
 */
export function getVisibleEditor(): ActiveEditor | null {
  const ed = getActiveEditor();
  return ed && !ed.view.dom.closest(".invisible") ? ed : null;
}

// Every mounted code editor by file, so a feature can reach the editor for a
// path it just opened (e.g. to show the agent's changes there).
// A file can be open in more than one editor (split panes, a second tab).
const byPath = new Map<string, EditorView[]>();
const pathKey = (p: string) => p.replace(/\\/g, "/").toLowerCase();

export interface EditorFile {
  isDirty: () => boolean;
  save: () => Promise<void>;
}
const files = new WeakMap<EditorView, EditorFile>();
const paths = new WeakMap<EditorView, string>();

/** Open files with unsaved changes, with their text as the editor has it. */
export function dirtyEditors(): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const list of byPath.values()) {
    const view = list.find((v) => v.dom.isConnected && files.get(v)?.isDirty());
    const path = view && paths.get(view);
    if (view && path) out.push({ path, text: view.state.doc.toString() });
  }
  return out;
}

/** The file behind an editor: whether it has unsaved changes, and saving it. */
export const editorFile = (view: EditorView): EditorFile | null => files.get(view) ?? null;

const watchers = new Set<() => void>();

/** Calls `fn` whenever an editor opens or closes. */
export function onEditorsChanged(fn: () => void): () => void {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}

const typed = new Map<EditorView, Set<() => void>>();

/** Told by the editor itself: listeners added to a view are lost when it is reconfigured. */
export function noteDocChanged(view: EditorView): void {
  for (const fn of typed.get(view) ?? []) fn();
}

/** Calls `fn` after every change to the text of `view`. */
export function onDocChanged(view: EditorView, fn: () => void): () => void {
  const fns = typed.get(view) ?? new Set();
  typed.set(view, fns.add(fn));
  return () => {
    fns.delete(fn);
    if (!fns.size) typed.delete(view);
  };
}

export function registerEditorView(path: string, view: EditorView, file?: EditorFile): void {
  if (file) files.set(view, file);
  paths.set(view, path);
  for (const fn of watchers) queueMicrotask(fn);
  const k = pathKey(path);
  byPath.set(k, [...(byPath.get(k) ?? []).filter((v) => v !== view), view]);
}

export function unregisterEditorView(view: EditorView): void {
  for (const [k, list] of byPath) {
    const rest = list.filter((v) => v !== view);
    if (rest.length) byPath.set(k, rest);
    else byPath.delete(k);
  }
  for (const fn of watchers) queueMicrotask(fn);
}

/** The other editors open on the same file as `view`. */
export function twinsOf(view: EditorView): EditorView[] {
  const path = paths.get(view);
  return path ? (byPath.get(pathKey(path)) ?? []).filter((v) => v !== view && v.dom.isConnected) : [];
}

/** The editor showing `path`: the one on screen when there are several, else the latest. */
export function editorViewForPath(path: string): EditorView | null {
  const live = (byPath.get(pathKey(path)) ?? []).filter((v) => v.dom.isConnected);
  // Background tabs stay laid out but hidden (visibility, aria-hidden).
  const onScreen = live.filter((v) => !v.dom.closest('[aria-hidden="true"]') && (v.dom.checkVisibility?.({ visibilityProperty: true }) ?? true));
  const pool = onScreen.length ? onScreen : live;
  if (active && pool.includes(active.view)) return active.view;
  return pool[pool.length - 1] ?? null;
}
