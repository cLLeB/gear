// The pieces each multi-file tab shows. Kept on this machine, so the tabs
// come back after a restart.

import { app } from "@/app/appBridge";
import { toast } from "sonner";
import { filesFrom, type MultiDoc, type PlaceInFile } from "./model";

const KEY = "gear.multi";
const KEEP = 20;
export const MAX_FILES = 200;
const PREFIX = "gear-multi://";

type Saved = Record<string, MultiDoc>;

function read(): Saved {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" ? (v as Saved) : {};
  } catch {
    return {};
  }
}

export const multiDocFor = (path: string): MultiDoc | null => read()[path.slice(PREFIX.length).split("/")[0]] ?? null;

/** Opens every place in one tab, to read and edit together. */
export function openTogether(title: string, places: readonly PlaceInFile[]): void {
  const all = filesFrom(places);
  if (!all.length) return void toast.info("Nothing to open");
  const files = all.slice(0, MAX_FILES);
  if (files.length < all.length) toast.info(`Showing the first ${MAX_FILES} of ${all.length} files`);
  const id = Date.now().toString(36);
  try {
    const kept = Object.entries(read()).slice(-(KEEP - 1));
    localStorage.setItem(KEY, JSON.stringify({ ...Object.fromEntries(kept), [id]: { title, root: app().workspaceRoot(), files } satisfies MultiDoc }));
  } catch {
    return void toast.error("Too many places to open together", { description: "Narrow the results and try again." });
  }
  // The end of the path is the tab's name.
  app().openFile(`${PREFIX}${id}/${title.replace(/[\\/]/g, "∕").replace(/[?#]/g, " ").slice(0, 60)}`);
}
