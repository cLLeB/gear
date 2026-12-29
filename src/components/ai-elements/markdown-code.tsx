"use client";

import { isValidElement, type ReactNode, useEffect, useState } from "react";

import { app } from "@/app/appBridge";
import { fileIndex, resolveFileRef } from "@/modules/ai/lib/fileRefs";

import { ChatCodeBlock } from "./chat-code";

// Streamdown may hand us code as nested React elements (syntax-highlighted
// spans) rather than a flat string; walk the tree so the copied/rendered code
// keeps its full text instead of "[object Object]".
export function markdownCodeText(children?: ReactNode): string {
  if (children == null || typeof children === "boolean") return "";
  if (typeof children === "string" || typeof children === "number") {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map((child) => markdownCodeText(child)).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(children)) {
    return markdownCodeText(children.props.children);
  }
  return "";
}

/**
 * Streamdown `components.code` override. Handles both inline (`code`) and
 * fenced blocks (className "language-X"). Fenced blocks delegate to the
 * Lezer-based renderer; inline stays a plain pill, or a link when it names
 * one of the workspace's files.
 */
export function MarkdownCode({
  className,
  children,
  // The markdown tree node; not an HTML attribute.
  node: _node,
  ...rest
}: {
  className?: string;
  children?: ReactNode;
  node?: unknown;
}) {
  const match = className?.match(/language-(\w+)/);
  if (!match) return <InlineCode {...rest}>{children}</InlineCode>;

  const code = markdownCodeText(children).replace(/\n$/, "");
  return <ChatCodeBlock code={code} lang={match[1] ?? null} />;
}

const PILL = "rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[0.875em] text-foreground";

function InlineCode({ children, ...rest }: { children?: ReactNode }) {
  const text = markdownCodeText(children);
  const [target, setTarget] = useState<{ path: string; line?: number; root: string } | null>(null);
  useEffect(() => {
    let root: string | null = null;
    try {
      root = app().workspaceRoot();
    } catch {
      return;
    }
    // Only what could be a file name is looked up.
    if (!root || !/\.[A-Za-z0-9]{1,10}(?:[:#]|$)/.test(text)) return;
    let live = true;
    const r = root;
    void fileIndex(r)
      .then((index) => {
        const ref = resolveFileRef(text, index, r);
        if (live) setTarget(ref ? { ...ref, root: r } : null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [text]);
  if (!target)
    return (
      <code className={PILL} {...rest}>
        {children}
      </code>
    );
  const open = () => app().openFile(`${target.root.replace(/[\\/]+$/, "")}/${target.path}`, target.line);
  return (
    <code
      role="link"
      tabIndex={0}
      className={`${PILL} cursor-pointer underline decoration-dotted underline-offset-2 hover:text-primary`}
      title={`Open ${target.path}${target.line ? ` at line ${target.line}` : ""}`}
      data-file-ref={target.path}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === "Enter") open();
      }}
      {...rest}
    >
      {children}
    </code>
  );
}
