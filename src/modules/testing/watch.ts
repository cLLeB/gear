// Reruns tests when code changes, whoever changed it: the editor, an AI or a
// tool in a terminal. Only what a change touches runs, where the framework can
// tell; while a run is going, changes wait for the next one.

import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";
import { create } from "zustand";
import { app } from "@/app/appBridge";
import { native } from "@/modules/ai/lib/native";
import { listenFsChanged, watchAdd, watchRemove } from "@/modules/explorer/lib/watch";
import { frameworkFor, type Framework } from "./model";
import { discoverTests, projectOf, rediscoverFile, resultKey, runTests, useTestingStore, type TestFile } from "./store";

export const useTestWatch = create<{ on: boolean }>(() => ({ on: false }));

const SETTLE_MS = 400;
const MAX_FOLDERS = 1500;
const SOURCES = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,vue,svelte,py,go,rs}";
// Vite writes *.timestamp-*.mjs next to its config on every run.
const IGNORE = /(^|\/)(node_modules|dist|build|out|target|\.venv|venv|vendor|\.git|coverage|__pycache__)\/|\.timestamp-/;

const norm = (p: string) => p.replace(/\\/g, "/");

/** The frameworks whose tests a change to this file can break. */
export function frameworksFor(path: string, present: ReadonlySet<Framework>): Framework[] {
  const p = norm(path);
  if (IGNORE.test(p)) return [];
  const can: Framework[] = /\.([cm]?[jt]sx?|vue|svelte|json|snap)$/.test(p) ? ["vitest", "jest"] : /\.pyi?$/.test(p) ? ["pytest"] : /\.go$|\/go\.mod$/.test(p) ? ["go"] : /\.rs$|\/Cargo\.toml$/.test(p) ? ["cargo"] : [];
  return can.filter((f) => present.has(f));
}

/** pytest can't tell what a module touches: its own test files, those that
 *  import it by name, or (empty) all of them. */
export function pytestFilesFor(changed: string[], tests: { path: string; source: string }[]): string[] {
  const hit = new Set<string>();
  for (const c of changed.map(norm)) {
    if (tests.some((t) => t.path === c)) {
      hit.add(c);
      continue;
    }
    const parts = c.replace(/\.pyi?$/, "").split("/");
    const last = parts.pop() ?? "";
    const name = last === "__init__" ? (parts.pop() ?? "") : last;
    if (!name || name === "conftest") return [];
    const uses = new RegExp(`^\\s*(?:from|import)\\b.*\\b${name.replace(/[^\w]/g, "")}\\b`, "m");
    const mine = tests.filter((t) => uses.test(t.source) || new RegExp(`/(test_${name}|${name}_test)\\.py$`).test(t.path));
    // Used only through other modules: any test may be touched.
    if (!mine.length) return [];
    for (const t of mine) hit.add(t.path);
  }
  return [...hit];
}

/** Tests that worked before this run and don't now. */
export function newlyFailing(before: Record<string, { status: string }>, after: Record<string, { status: string }>, files: TestFile[]): string[] {
  return files.flatMap((f) => f.tests.filter((t) => t.kind === "test" && after[resultKey(f.path, t.id)]?.status === "failed" && before[resultKey(f.path, t.id)]?.status !== "failed").map((t) => t.name));
}

const pending = new Set<string>();
/** What a file held when it was last seen, so that rewriting the same text is no change. */
const seen = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let busy = false;
let lastError = "";
let stop: (() => void) | null = null;

const present = () => new Set(useTestingStore.getState().files.map((f) => f.framework));

function changed(paths: string[]): void {
  const have = present();
  for (const p of paths) if (frameworksFor(p, have).length) pending.add(norm(p));
  if (pending.size) plan();
}

function plan(): void {
  clearTimeout(timer);
  timer = setTimeout(() => void run(), SETTLE_MS);
}

async function run(): Promise<void> {
  if (!useTestWatch.getState().on) return;
  // Also waits for a run the user started.
  if (busy || useTestingStore.getState().running) return plan();
  busy = true;
  try {
    const paths = [...pending];
    pending.clear();
    const real: string[] = [];
    for (const p of paths) {
      const r = await native.readFile(p).catch(() => null);
      if (r?.kind !== "text" || seen.get(p) === r.content) continue;
      seen.set(p, r.content);
      real.push(p);
      if (frameworkFor(p)) rediscoverFile(p, r.content);
    }
    const have = present();
    const groups = new Map<string, { framework: Framework; root: string; files: string[] }>();
    for (const p of real) {
      for (const framework of frameworksFor(p, have)) {
        const root = await projectOf(p, framework);
        const key = `${framework} ${root}`;
        const g = groups.get(key) ?? { framework, root, files: [] };
        g.files.push(p);
        groups.set(key, g);
      }
    }
    for (const g of groups.values()) {
      if (useTestWatch.getState().on) await runGroup(g.framework, g.root, g.files);
    }
  } finally {
    busy = false;
  }
}

async function runGroup(framework: Framework, root: string, changedFiles: string[]): Promise<void> {
  const label = `tests for ${changedFiles.length === 1 ? changedFiles[0].replace(/^.*\//, "") : `${changedFiles.length} changed files`}`;
  let files = changedFiles;
  if (framework === "pytest") {
    const tests = useTestingStore.getState().files.filter((f) => f.framework === "pytest" && f.path.startsWith(`${root}/`));
    const sources = await Promise.all(tests.map((f) => native.readFile(f.path).catch(() => null)));
    files = pytestFilesFor(changedFiles, tests.map((f, i) => ({ path: f.path, source: sources[i]?.kind === "text" ? sources[i].content : "" })));
  }
  const before = useTestingStore.getState().results;
  const out = await runTests({ framework, changed: { root, files, label } });
  if (!out) return;
  if (out.error) {
    if (out.error !== lastError) toast.error("The tests couldn't run", { id: "test-watch", description: out.error.split("\n").slice(-6).join("\n").slice(0, 500), action: undefined });
    lastError = out.error;
    return;
  }
  lastError = "";
  const s = useTestingStore.getState();
  const broke = newlyFailing(before, s.results, s.files);
  // A file that can't load has no tests to mark.
  const unloaded = out.results.filter((r) => r.id === "(file)" && r.status === "failed");
  const show = { label: "Show", onClick: () => window.dispatchEvent(new CustomEvent("gear:show-testing-panel")) };
  if (broke.length) toast.error(`${broke.length} test${broke.length === 1 ? "" : "s"} broke`, { id: "test-watch", description: broke.slice(0, 5).join("\n"), action: show });
  else if (unloaded.length) toast.error("A test file couldn't be loaded", { id: "test-watch", description: unloaded[0].message?.slice(0, 300), action: show });
  else {
    const failing = (r: Record<string, { status: string }>) => Object.values(r).some((x) => x.status === "failed");
    if (failing(before) && !failing(s.results)) toast.success("All tests pass again", { id: "test-watch", description: undefined, action: undefined });
  }
}

export async function toggleTestWatch(): Promise<void> {
  if (useTestWatch.getState().on) return stopTestWatch();
  const root = app().workspaceRoot()?.replace(/[\\/]+$/, "");
  if (!root) return void toast.info("Open a folder first");
  if (!useTestingStore.getState().files.length) await discoverTests();
  if (!useTestingStore.getState().files.length) return void toast.info("No tests found in the workspace");
  if (useTestWatch.getState().on) return;
  useTestWatch.setState({ on: true });
  const g = await native.glob({ pattern: SOURCES, root, maxResults: 20_000 }).catch(() => null);
  if (!useTestWatch.getState().on || stop) return;
  const hits = (g?.hits ?? []).filter((h) => !IGNORE.test(norm(h.rel)));
  const folders = [...new Set([root, ...hits.map((h) => norm(h.path).replace(/\/[^/]*$/, ""))])].slice(0, MAX_FOLDERS);
  watchAdd(folders);
  const offs = [listenFsChanged(changed), listen<{ path: string }>("fs:file-written", (e) => changed([e.payload.path]))];
  stop = () => {
    watchRemove(folders);
    for (const o of offs) void o.then((f) => f());
  };
  toast.success("Tests rerun when code changes", { description: "Only what a change touches runs. You hear about it when a test breaks." });
}

export function stopTestWatch(): void {
  useTestWatch.setState({ on: false });
  stop?.();
  stop = null;
  clearTimeout(timer);
  pending.clear();
  seen.clear();
}
