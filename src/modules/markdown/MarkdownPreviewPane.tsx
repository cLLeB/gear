import { convertFileSrc } from "@tauri-apps/api/core";
import { type ComponentProps, type MouseEvent, useMemo, useRef } from "react";
import { defaultRehypePlugins, Streamdown } from "streamdown";
import { app } from "@/app/appBridge";
import { MarkdownCode } from "@/components/ai-elements/markdown-code";
import { cn } from "@/lib/utils";
import { openFileToSide } from "@/modules/tabs/splitActions";
import { MarkdownLink, type MarkdownLinkProps } from "./MarkdownLink";
import { headingSlug, localTarget, rehypeSourceLines, rehypeWrittenAddresses, withoutFrontMatter } from "./model";
import { useEditorFor, useMarkdownSource } from "./useMarkdownSource";
import { useScrollSync } from "./useScrollSync";

type Written = { "data-written"?: string };

type Props = {
  path: string;
  visible: boolean;
  onEditRaw?: () => void;
};

// After the page is cleaned of unsafe HTML, which would take these marks out.
const { harden, ...cleaning } = defaultRehypePlugins;
const rehypePlugins = [...Object.values(cleaning), rehypeWrittenAddresses, harden, rehypeSourceLines];

const button = "rounded px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent/40 hover:text-foreground";

export function MarkdownPreviewPane({ path, visible, onEditRaw }: Props) {
  const page = useRef<HTMLDivElement>(null);
  const editor = useEditorFor(path);
  const source = useMarkdownSource(path, editor, visible);
  const { goToLine } = useScrollSync(page, editor, visible && source.kind === "ready");

  const components = useMemo(() => {
    const goToAnchor = (anchor: string) => {
      const want = headingSlug(safeDecode(anchor));
      const heading = [...(page.current?.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6") ?? [])].find((h) => headingSlug(h.textContent ?? "") === want);
      heading?.scrollIntoView({ block: "start", behavior: "smooth" });
    };
    return {
      code: MarkdownCode,
      a: ({ "data-written": written, ...props }: MarkdownLinkProps & Written) => {
        const href = written ?? props.href ?? "";
        const file = localTarget(path, href, app().workspaceRoot());
        if (!file && !href.startsWith("#")) return <MarkdownLink {...props} />;
        return (
          <MarkdownLink
            {...props}
            title={props.title ?? file?.path}
            onClick={(e) => {
              e.preventDefault();
              if (!file) goToAnchor(href.slice(1));
              else if (e.ctrlKey || e.metaKey) openFileToSide(file.path);
              else app().openFile(file.path);
            }}
          />
        );
      },
      img: ({ node: _node, src, alt, "data-written": written, ...props }: ComponentProps<"img"> & Written & { node?: unknown }) => {
        const file = localTarget(path, written ?? (typeof src === "string" ? src : ""), app().workspaceRoot());
        return <img {...props} alt={alt ?? ""} src={file ? convertFileSrc(file.path) : src} className="inline-block max-w-full rounded-md" loading="lazy" />;
      },
    };
  }, [path]);

  const onDoubleClick = (e: MouseEvent) => {
    const line = Number((e.target as HTMLElement).closest<HTMLElement>("[data-line]")?.dataset.line);
    if (!line || !editor) return;
    window.getSelection()?.removeAllRanges();
    goToLine(line);
  };

  const content = source.kind === "ready" ? source.content : null;
  const shown = useMemo(() => (content === null ? "" : withoutFrontMatter(content)), [content]);

  return (
    <div className={cn("flex h-full w-full flex-col overflow-hidden rounded-md border border-border/60 bg-background", !visible && "pointer-events-none")}>
      {onEditRaw && (
        <div className="flex shrink-0 items-center justify-end border-b border-border/50 px-2 py-1">
          <button type="button" onClick={() => openFileToSide(path, { raw: true, side: "first" })} className={button} title="Edit the Markdown with this page beside it, updated as you type">
            Edit beside
          </button>
          <button type="button" onClick={onEditRaw} className={button} title="Open the raw Markdown in the code editor">
            Edit raw
          </button>
        </div>
      )}
      <div ref={page} className="min-h-0 flex-1 overflow-auto px-6 py-4" onDoubleClick={onDoubleClick} title={editor ? "Double-click to go to that line in the editor" : undefined} data-markdown-page>
        {source.kind === "loading" && <p className="text-[12px] text-muted-foreground">Loading…</p>}
        {source.kind === "error" && <p className="text-[12px] text-destructive">Failed to read file: {source.message}</p>}
        {source.kind === "binary" && <p className="text-[12px] text-muted-foreground">Binary file — cannot render as markdown.</p>}
        {source.kind === "toolarge" && (
          <p className="text-[12px] text-muted-foreground">
            File is {source.size} bytes; limit {source.limit}.
          </p>
        )}
        {source.kind === "ready" && (
          <Streamdown className="prose-sm [&>*:first-child]:mt-0 [&>*:last-child]:mb-0" components={components} rehypePlugins={rehypePlugins} mode="static" parseIncompleteMarkdown={false}>
            {shown}
          </Streamdown>
        )}
      </div>
    </div>
  );
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
