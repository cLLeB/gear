import { app } from "@/app/appBridge";
import { getActiveEditor } from "@/modules/editor/lib/activeEditor";

/** The focused tab's file, else the last focused editor's. */
export function activeFilePath(): string | null {
  const tab = app().tabs().find((t) => t.id === app().activeTabId());
  if (tab?.kind === "editor" && tab.path) return tab.path;
  return getActiveEditor()?.path ?? null;
}
