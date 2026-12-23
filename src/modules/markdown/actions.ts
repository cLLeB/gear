import { app } from "@/app/appBridge";
import { openFileToSide } from "@/modules/tabs/splitActions";
import { toast } from "sonner";

export const isMarkdownFile = (path: string): boolean => /\.(md|markdown)$/i.test(path) && !path.startsWith("gear-");

/** The rendered page next to its editor; typing stays in the editor. */
export const previewBeside = (path: string): void => openFileToSide(path, { stay: true });

function togglePage(): void {
  const tab = app().tabs().find((t) => t.id === app().activeTabId());
  if (tab?.kind === "editor" && isMarkdownFile(tab.path)) previewBeside(tab.path);
  else if (tab?.kind === "markdown") openFileToSide(tab.path, { raw: true, side: "first" });
  else toast.info("Open a Markdown file first");
}

export const MARKDOWN_ACTIONS = [
  { id: "markdown.beside", label: "Markdown: Edit with the page beside", keywords: ["preview", "live", "side by side", "readme", "render", "scroll sync"], run: togglePage },
];
