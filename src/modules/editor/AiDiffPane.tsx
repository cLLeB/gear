import { Button } from "@/components/ui/button";
import { usePreferencesStore } from "@/modules/settings/preferences";
import type { AiDiffStatus } from "@/modules/tabs";
import { unifiedMergeView } from "@codemirror/merge";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { AiMagicIcon, Cancel01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef } from "react";
import { ReviewBar } from "./ReviewBar";
import { reviewComments } from "./lib/reviewComments";
import { buildSharedExtensions, languageCompartment } from "./lib/extensions";
import { lineStats } from "./lib/lineStats";
import { resolveLanguage, resolveLanguageSync } from "./lib/languageResolver";
import { EDITOR_THEME_EXT } from "./lib/themes";

type Props = {
  path: string;
  originalContent: string;
  proposedContent: string;
  status: AiDiffStatus;
  isNewFile: boolean;
  onAccept: () => void;
  onReject: () => void;
};

const SHARED_EXT: Extension[] = buildSharedExtensions();
const READONLY_EXT: Extension[] = [
  EditorState.readOnly.of(true),
  EditorView.editable.of(false),
];

const DIFF_THEME = EditorView.theme({
  // ".cm-changedLine": {
  //   backgroundColor:
  //     "color-mix(in srgb, #22c55e 10%, transparent) !important",
  // },
  // ".cm-merge-b .cm-changedText, .cm-merge-b ins.cm-insertedLine": {
  //   background:
  //     "color-mix(in srgb, #22c55e 28%, transparent) !important",
  //   textDecoration: "none !important",
  //   borderRadius: "2px",
  // },
  // ".cm-deletedChunk": {
  //   backgroundColor:
  //     "color-mix(in srgb, #ef4444 8%, transparent)",
  //   paddingLeft: "6px",
  //   paddingTop: "1px",
  //   paddingBottom: "1px",
  // },
  // ".cm-deletedChunk .cm-deletedText, .cm-deletedLine del": {
  //   background:
  //     "color-mix(in srgb, #ef4444 26%, transparent) !important",
  //   textDecoration: "none !important",
  //   borderRadius: "2px",
  // },
  // ".cm-changeGutter": {
  //   width: "3px",
  // },
  // ".cm-changedLineGutter": {
  //   backgroundColor: "#22c55e",
  // },
  // ".cm-deletedLineGutter": {
  //   backgroundColor: "#ef4444",
  // },
  ".cm-changedText": {
    background: "#88ff881a !important",
  },
});

const STATUS_LABEL: Record<AiDiffStatus, string> = {
  pending: "Pending review",
  approved: "Applied",
  rejected: "Rejected",
};


export function AiDiffPane({
  path,
  originalContent,
  proposedContent,
  status,
  isNewFile,
  onAccept,
  onReject,
}: Props) {
  const cmRef = useRef<ReactCodeMirrorRef>(null);
  const editorThemeId = usePreferencesStore((s) => s.editorTheme);
  const themeExt = EDITOR_THEME_EXT[editorThemeId] ?? EDITOR_THEME_EXT.atomone;

  const initialLang = useMemo(() => resolveLanguageSync(path), [path]);
  const extensions = useMemo(
    () => [
      ...SHARED_EXT,
      languageCompartment.of(initialLang ?? []),
      ...READONLY_EXT,
      unifiedMergeView({
        original: originalContent,
        mergeControls: false,
        highlightChanges: true,
        gutter: true,
        syntaxHighlightDeletions: true,
        collapseUnchanged: { margin: 3, minSize: 6 },
      }),
      DIFF_THEME,
      reviewComments(path),
    ],
    [originalContent, initialLang, path],
  );

  useEffect(() => {
    if (initialLang) return;
    let cancelled = false;
    resolveLanguage(path).then((ext) => {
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
  }, [path, initialLang]);

  const stats = useMemo(
    () => lineStats(originalContent, proposedContent),
    [originalContent, proposedContent],
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-border/60 bg-background" data-ai-diff>
      <div className="@container/diff flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-card/60 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="hidden size-6 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary @xl/diff:flex">
            <HugeiconsIcon icon={AiMagicIcon} size={12} />
          </span>
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
              status === "pending" && "bg-amber-500/15 text-amber-600 dark:text-amber-400",
              status === "approved" && "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
              status !== "pending" && status !== "approved" && "bg-muted text-muted-foreground",
            )}
          >
            {STATUS_LABEL[status]}
          </span>
          {isNewFile ? (
            <span className="shrink-0 rounded-full border border-border/60 bg-accent/40 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              New file
            </span>
          ) : null}
          <span
            className="min-w-0 truncate text-[12px] font-medium"
            title={path}
          >
            {path.replace(/\\/g, "/").split("/").pop()}
            <span className="ml-1.5 hidden font-mono text-[10.5px] font-normal text-muted-foreground @2xl/diff:inline">{path.replace(/\\/g, "/").split("/").slice(-3, -1).join("/")}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
            <span className="text-emerald-600 dark:text-emerald-400">
              +{stats.added}
            </span>
            <span className="text-rose-600 dark:text-rose-400">
              −{stats.removed}
            </span>
          </span>
        </div>
        {status === "pending" ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              size="sm"
              variant="default"
              onClick={onAccept}
              title="Accept the change"
              className="h-7 gap-1.5 rounded-lg"
            >
              <HugeiconsIcon icon={Tick02Icon} size={13} strokeWidth={2} />
              <span className="hidden @md/diff:inline">Accept</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={onReject}
              title="Reject the change"
              className="h-7 gap-1.5 rounded-lg"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={13} strokeWidth={2} />
              <span className="hidden @md/diff:inline">Reject</span>
            </Button>
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        <CodeMirror
          ref={cmRef}
          value={proposedContent}
          theme={themeExt}
          extensions={extensions}
          editable={false}
          height="100%"
          className="h-full"
          basicSetup={{
            lineNumbers: true,
            foldGutter: true,
            highlightActiveLine: false,
            highlightActiveLineGutter: false,
            searchKeymap: true,
          }}
        />
      </div>
      <ReviewBar beforeSend={status === "pending" ? onReject : undefined} />
    </div>
  );
}
