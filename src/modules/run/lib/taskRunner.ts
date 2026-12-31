// Detect and run project tasks from the palette.

import { app } from "@/app/appBridge";
import { native } from "@/modules/ai/lib/native";
import { quickPick } from "@/modules/quick-pick";
import { isLeafCommandRunning } from "@/modules/terminal";
import { guardedSubmit } from "@/modules/terminal/features/guardedSubmit";
import { getActiveEditor } from "@/modules/editor/lib/activeEditor";
import { toast } from "sonner";
import { detectTasks, TASK_FILES, type DetectedTask } from "./taskDetect";
import { loadVsTasks, runVsTaskInTerminal } from "./vscodeTaskRunner";
import type { VsTask } from "./vscodeTasks";

const SOURCE_LABEL: Record<string, string> = {
  vscode: "tasks.json",
  npm: "npm scripts",
  pnpm: "pnpm scripts",
  yarn: "yarn scripts",
  bun: "bun scripts",
  make: "Makefile",
  just: "justfile",
  deno: "Deno tasks",
  composer: "Composer scripts",
  task: "Taskfile",
  pdm: "PDM scripts",
  python: "Python",
  cargo: "Cargo",
  go: "Go",
  compose: "Docker Compose",
};

let lastTask: { root: string; task: DetectedTask } | null = null;
// The tasks.json tasks behind the "vscode" entries, as last read.
let vsTasks: VsTask[] = [];

/** The workspace's .vscode/tasks.json tasks Gear can run; a toast when the file is broken. */
async function readVsTasks(root: string): Promise<VsTask[]> {
  try {
    vsTasks = await loadVsTasks(root, getActiveEditor()?.path);
  } catch (e) {
    vsTasks = [];
    toast.error("Couldn't read .vscode/tasks.json", { description: String(e) });
  }
  return vsTasks.filter((t) => !t.unsupported && (t.command || t.dependsOn.length));
}

export async function loadProjectTasks(root: string): Promise<DetectedTask[]> {
  const entries = await native.readDirAll(root);
  const names = entries.filter((e) => e.kind !== "dir").map((e) => e.name);
  const wanted = TASK_FILES.filter((f) => names.includes(f));
  const contents = new Map<string, string>();
  await Promise.all(
    wanted.map(async (name) => {
      try {
        const res = await native.readFile(`${root.replace(/[\\/]+$/, "")}/${name}`);
        if (res.kind === "text") contents.set(name, res.content);
      } catch {
        // unreadable: the parser just sees nothing
      }
    }),
  );
  const own = (await readVsTasks(root)).map((t): DetectedTask => ({ label: t.label, command: t.command || `runs ${t.dependsOn.join(", ")}`, source: "vscode", detail: t.background ? "keeps running" : undefined }));
  return [...own, ...detectTasks(names, (n) => contents.get(n) ?? null)];
}

function runTask(root: string, task: DetectedTask, where: "tab" | "here"): void {
  lastTask = { root, task };
  // With what it depends on, in its own folder: always a tab of its own.
  if (task.source === "vscode") {
    try {
      runVsTaskInTerminal(task.label, vsTasks);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
    return;
  }
  const leaf = app().activeTerminalLeaf();
  if (where === "here" && leaf !== null && !isLeafCommandRunning(leaf)) {
    void guardedSubmit(leaf, task.command);
    return;
  }
  app().openTerminal({ cwd: root, command: task.command });
}

export async function pickAndRunTask(): Promise<void> {
  const root = app().workspaceRoot();
  if (!root) {
    toast.error("Open a folder first");
    return;
  }
  const task = await quickPick(
    loadProjectTasks(root).then((tasks) =>
      tasks.map((t) => ({
        label: t.label,
        description: t.command,
        detail: t.detail,
        group: SOURCE_LABEL[t.source] ?? t.source,
        keywords: [t.source, t.detail ?? ""],
        value: t,
      })),
    ),
    {
      title: "Run task",
      placeholder: "Search scripts, make targets, recipes…",
      emptyText: "No tasks detected in this project",
    },
  );
  if (!task) return;
  if (task.source === "vscode") return runTask(root, task, "tab");
  const where = await quickPick(
    [
      { label: "Run in a new terminal tab", value: "tab" as const },
      { label: "Run in the current terminal", value: "here" as const },
    ],
    { title: task.command },
  );
  if (where) runTask(root, task, where);
}

/** VS Code's Run build task: the default build task of tasks.json, else a build script. */
export async function runBuildTask(): Promise<void> {
  const root = app().workspaceRoot();
  if (!root) return void toast.error("Open a folder first");
  const tasks = await loadProjectTasks(root);
  const builds = vsTasks.filter((t) => t.group === "build" && !t.unsupported);
  const pick = builds.find((t) => t.isDefault) ?? (builds.length === 1 ? builds[0] : null);
  const chosen = pick
    ? tasks.find((t) => t.source === "vscode" && t.label === pick.label)
    : builds.length > 1
      ? await quickPick(
          tasks.filter((t) => t.source === "vscode" && builds.some((b) => b.label === t.label)).map((t) => ({ label: t.label, description: t.command, value: t })),
          { title: "Run build task" },
        )
      : tasks.find((t) => t.label === "build");
  if (chosen) return runTask(root, chosen, "tab");
  if (builds.length <= 1) toast.info("No build task here", { description: 'Mark one in .vscode/tasks.json with "group": "build", or add a build script.' });
}

export function rerunLastTask(): void {
  if (!lastTask) {
    toast.info("No task has been run yet");
    return;
  }
  runTask(lastTask.root, lastTask.task, "tab");
}
