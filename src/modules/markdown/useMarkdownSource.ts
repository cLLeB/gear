import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { EditorView } from "@codemirror/view";
import { editorViewForPath, onDocChanged, onEditorsChanged } from "@/modules/editor/lib/activeEditor";
import { listenFsChanged } from "@/modules/explorer/lib/watch";
import { currentWorkspaceEnv } from "@/modules/workspace";

type ReadResult = { kind: "text"; content: string; size: number } | { kind: "binary"; size: number } | { kind: "toolarge"; size: number; limit: number };

export type MarkdownSource =
  | { kind: "loading" }
  | { kind: "ready"; content: string }
  | { kind: "binary" }
  | { kind: "toolarge"; size: number; limit: number }
  | { kind: "error"; message: string };

const samePath = (a: string, b: string) => a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();

/** The editor open on `path`, kept up to date as editors come and go. */
export function useEditorFor(path: string): EditorView | null {
  const [view, setView] = useState(() => editorViewForPath(path));
  useEffect(() => {
    const look = () => setView(editorViewForPath(path));
    look();
    return onEditorsChanged(look);
  }, [path]);
  return view;
}

/** What the page shows: the editor's text as it is typed, else the file, read again when it changes. */
export function useMarkdownSource(path: string, view: EditorView | null, visible: boolean): MarkdownSource {
  const [source, setSource] = useState<MarkdownSource>({ kind: "loading" });

  useEffect(() => {
    if (!view || !visible) return;
    let timer = 0;
    const show = () => setSource({ kind: "ready", content: view.state.doc.toString() });
    // A long document takes longer to draw, so it is drawn less often.
    const wait = () => Math.min(600, 80 + view.state.doc.length / 500);
    show();
    const stop = onDocChanged(view, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(show, wait());
    });
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [view, visible]);

  useEffect(() => {
    if (view || !visible) return;
    let live = true;
    const read = () =>
      invoke<ReadResult>("fs_read_file", { path, workspace: currentWorkspaceEnv() })
        .then((r) => live && setSource(r.kind === "text" ? { kind: "ready", content: r.content } : r))
        .catch((e) => live && setSource({ kind: "error", message: String(e) }));
    void read();
    const stops = [
      listenFsChanged((paths) => {
        if (paths.some((p) => samePath(p, path))) void read();
      }),
      getCurrentWebviewWindow().listen<{ path: string }>("fs:file-written", (e) => {
        if (samePath(e.payload.path, path)) void read();
      }),
    ];
    return () => {
      live = false;
      for (const s of stops) void s.then((stop) => stop()).catch(() => {});
    };
  }, [path, view, visible]);

  return source;
}
