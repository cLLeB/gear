/**
 * Imperative shell over the pure run planners: work out which config applies,
 * clear the trust gate if the project supplied it, bring up the space's Run
 * terminal in the Run panel under the editor, and type it in. Everything
 * decidable without a PTY lives in `resolve.ts` / `plan.ts` / `trust.ts` /
 * `interpreter.ts`; this file only sequences.
 */

import { invoke } from "@tauri-apps/api/core";
import { useCallback } from "react";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { IS_WINDOWS } from "@/lib/platform";
import { basename, dirname } from "@/lib/toolkit/pathUtils";
import { native } from "@/modules/ai/lib/native";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { setTrustedRunProjects } from "@/modules/settings/store";
import { useWorkspaceConfigStore } from "@/modules/settings/workspaceConfig";
import {
  interruptLeaf,
  leafCwd,
  leafHasForegroundProcess,
  leafTerminal,
  submitToLeaf,
  whenSessionReady,
} from "@/modules/terminal";
import { quoteShellPath } from "@/modules/terminal/lib/quoteShellPath";
import { type InterpreterProbe, projectManagerPython, pythonInterpreter, relativePath } from "./interpreter";
import { clearScreenLine, planRunSubmission, shellDialect } from "./plan";
import { canRun, resolveRunSpec } from "./resolve";
import { goCommand, goSiblings } from "./golang";
import { withInputFile } from "./inputFile";
import { watchServedPage } from "./liveReload";
import { pickPort, webServe } from "./webPage";
import { ancestors, rustRun } from "./rust";
import { typescriptRunner } from "./typescript";
import { getRunArgs, withArgs } from "./runArgs";
import { useRunDock } from "./runDock";
import { clearRunProblems } from "./runProblems";
import { programOf, selectionCommand, selectionLanguage } from "./selection";
import { planRunLayers, withTrustedProject } from "./trust";
import type { RunConfig, RunSpec } from "./types";

export type OpenRunTerminal = (spec: RunSpec) => {
  spaceId: string;
  tabId: number;
  leafId: number;
  created: boolean;
  /** Shell backing the run terminal, for env syntax. Null when unknown. */
  shellPath: string | null;
};

/** Asks the user whether this workspace's own run configs may execute. */
export type TrustPrompt = (request: {
  workspaceRoot: string;
  configs: RunConfig[];
}) => Promise<boolean>;

/** Time for a SIGINT'd previous run to release the prompt before we type. */
const INTERRUPT_SETTLE_MS = 150;

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const probe: InterpreterProbe = {
  list: async (dir) => {
    try {
      const entries = await native.readDirAll(dir);
      return entries.map((e) => ({ name: e.name, isDir: e.kind === "dir" }));
    } catch {
      return null;
    }
  },
  which: (program) =>
    invoke<string | null>("lsp_detect", { command: program }).catch(() => null),
};

let nodeVersionCache: Promise<string | null> | null = null;
/** `node --version`, asked once per session. */
const nodeVersion = () =>
  (nodeVersionCache ??= native
    .runCommand("node --version", null, 10)
    .then((o) => (o.exit_code === 0 ? o.stdout.trim() : null))
    .catch(() => null));

const sameDir = (a: string, b: string) => {
  const n = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  return IS_WINDOWS ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};

/**
 * Built-in Python runs with the project's virtualenv, or a Python that exists;
 * and a file in the run's own folder is passed by name, so the echoed command
 * reads `python hello.py` rather than two full paths.
 */
async function preparePreset(spec: RunSpec, filePath: string, workspaceRoot: string | null): Promise<RunSpec> {
  if (spec.source !== "preset") return spec;
  if (spec.configId === "rust") {
    let crate: string | null = null;
    for (const dir of ancestors(dirname(filePath), workspaceRoot)) {
      const entries = await probe.list(dir);
      if (entries?.some((e) => !e.isDir && e.name === "Cargo.toml")) {
        crate = dir;
        break;
      }
    }
    return { ...spec, ...rustRun(filePath, crate, quoteShellPath, IS_WINDOWS) };
  }
  if (spec.configId === "html") {
    const py = await pythonInterpreter(spec.cwd, workspaceRoot, probe, IS_WINDOWS);
    const hasPython = py !== "python" || !!(await probe.which("python"));
    const served = webServe(filePath, workspaceRoot, hasPython ? quoteShellPath(py) : null, !!(await probe.which("node")), pickPort());
    if (!served) return { ...spec, command: 'echo "Serving a web page needs Python or Node.js on PATH."' };
    return { ...spec, command: served.command, cwd: served.cwd, openUrl: served.url };
  }
  if (spec.configId === "go") {
    const dir = dirname(filePath);
    const siblings = goSiblings(basename(filePath), ((await probe.list(dir)) ?? []).filter((e) => !e.isDir).map((e) => e.name));
    if (siblings.length) {
      const own = await readText(filePath);
      const others = await Promise.all(siblings.map((n) => readText(`${dir}/${n}`)));
      const command = goCommand(own ?? "", others.map((t) => t ?? ""), spec.command);
      if (command !== spec.command) return { ...spec, command, cwd: dir };
    }
  }
  let command = spec.command;
  if (spec.configId === "tsx") {
    const ts = await typescriptRunner(spec.cwd, workspaceRoot, probe, nodeVersion);
    command = command.replace(/^npx --yes tsx(?=\s)/, ts.runner);
  }
  const manager = spec.configId === "python" ? await projectManagerPython(spec.cwd, workspaceRoot, probe) : null;
  if (manager) {
    command = command.replace(/^python(?=\s)/, manager.prefix);
  } else if (spec.configId === "python") {
    const python = await pythonInterpreter(spec.cwd, workspaceRoot, probe, IS_WINDOWS);
    if (python !== "python") {
      const shown = python.includes("/") ? (relativePath(spec.cwd, python, IS_WINDOWS) ?? python) : python;
      command = command.replace(/^python(?=\s)/, quoteShellPath(shown));
    }
  }
  if (sameDir(dirname(filePath), spec.cwd)) {
    const full = quoteShellPath(filePath.replace(/\\/g, "/"));
    command = command.split(full).join(quoteShellPath(basename(filePath)));
  }
  return { ...spec, command };
}

/** A text file's contents, or null when it can't be read as text. */
async function readText(path: string): Promise<string | null> {
  try {
    const r = await native.readFile(path);
    return r.kind === "text" ? r.content : null;
  } catch {
    return null;
  }
}

/** A file's first line, or null when it can't be read as text. */
export async function readFirstLine(path: string): Promise<string | null> {
  const text = await readText(path);
  return text === null ? null : (text.split(/\r?\n/, 1)[0] ?? null);
}

export type RunFileOptions = {
  /** Program arguments; omitted means the ones remembered for this file. */
  args?: string;
  /** Run only this code from the file (Python and Node), starting at `startLine`. */
  selection?: { code: string; startLine: number; endLine: number };
  /** Feed this file to the program's stdin. */
  inputFile?: string;
};

export type RunFile = (filePath: string, options?: RunFileOptions) => Promise<void>;

/** The fully prepared run for a file (trust, config layers, interpreter, args), or null. */
export type ResolveRun = (filePath: string, options?: RunFileOptions) => Promise<(RunSpec & { args: string }) | null>;

export function useRunResolver(opts: {
  workspaceRoot: string | null;
  onUnsupported?: (message: string) => void;
  requestTrust?: TrustPrompt;
}): ResolveRun {
  const { workspaceRoot, onUnsupported, requestTrust } = opts;

  return useCallback(
    async (filePath: string, options: RunFileOptions = {}) => {
      const prefs = usePreferencesStore.getState();
      const projectConfigs =
        useWorkspaceConfigStore.getState().config?.run?.configs ?? [];

      let plan = planRunLayers({
        projectConfigs,
        settingsConfigs: prefs.runCustomConfigs,
        workspaceRoot,
        trustedRoots: prefs.trustedRunProjects,
      });

      // Project configs stay inert until this exact root is approved once.
      if (plan.needsTrust && workspaceRoot && requestTrust) {
        const approved = await requestTrust({
          workspaceRoot,
          configs: projectConfigs,
        });
        if (approved) {
          const trusted = withTrustedProject(
            usePreferencesStore.getState().trustedRunProjects,
            workspaceRoot,
          );
          await setTrustedRunProjects(trusted);
          plan = planRunLayers({
            projectConfigs,
            settingsConfigs: prefs.runCustomConfigs,
            workspaceRoot,
            trustedRoots: trusted,
          });
        }
      }

      const resolved = resolveRunSpec(filePath, {
        ...plan.layers,
        workspaceRoot: workspaceRoot ?? undefined,
        selectedId: workspaceRoot
          ? prefs.runSelectedConfigs[workspaceRoot]
          : undefined,
        firstLine: canRun(filePath, plan.layers) ? undefined : ((await readFirstLine(filePath)) ?? undefined),
      });
      if (!resolved) {
        onUnsupported?.(`No run command for ${basename(filePath)}`);
        return null;
      }
      const prepared = await preparePreset(resolved, filePath, workspaceRoot);
      const args = options.args ?? getRunArgs(filePath);
      return { ...prepared, command: withArgs(prepared.command, args), args };
    },
    [workspaceRoot, onUnsupported, requestTrust],
  );
}

export function useRunFile(opts: {
  openRunTerminal: OpenRunTerminal;
  resolveRun: ResolveRun;
}): RunFile {
  const { openRunTerminal, resolveRun } = opts;

  return useCallback(
    async (filePath: string, options: RunFileOptions = {}) => {
      const resolved = await resolveRun(filePath, options);
      if (!resolved) return;
      let spec = resolved;
      if (options.selection) {
        const lang = selectionLanguage(resolved.configId);
        const program = lang && programOf(resolved.command, quoteShellPath(basename(filePath)));
        if (!lang || !program) {
          toast.error("Running a selection works for Python and JavaScript files", { description: `This file runs with ${resolved.label}.` });
          return;
        }
        const { code, startLine, endLine } = options.selection;
        spec = {
          ...resolved,
          args: "",
          label: `${resolved.label} · lines ${startLine}–${endLine}`,
          command: selectionCommand(lang, program, code, filePath.replace(/\\/g, "/"), startLine),
        };
      }
      const { args } = spec;
      const prefs = usePreferencesStore.getState();

      const dock = useRunDock.getState();
      dock.show();
      const { spaceId, leafId, created, shellPath } = openRunTerminal(spec);
      await whenSessionReady(leafId);

      // Re-running while the last run is still going: stop it first, otherwise
      // the command would be typed into the running program's stdin instead.
      if (!created && (await leafHasForegroundProcess(leafId))) {
        interruptLeaf(leafId);
        await delay(INTERRUPT_SETTLE_MS);
      }

      // A freshly spawned shell already starts in spec.cwd, so it needs no cd.
      const currentCwd = created ? spec.cwd : leafCwd(leafId);
      const dialect = shellDialect(shellPath ?? (prefs.terminalShell || null));
      let shownArgs = args;
      if (options.inputFile) {
        const input = relativePath(spec.cwd, options.inputFile, IS_WINDOWS) ?? options.inputFile.replace(/\\/g, "/");
        const redirected = withInputFile(spec.command, input, dialect);
        if (!redirected) {
          toast.error("Can't feed an input file to this run from PowerShell", { description: "A path in it has spaces. Rename it, or run the program in a terminal with cmd." });
          return;
        }
        spec = { ...spec, command: redirected };
        shownArgs = `${args ? `${args} ` : ""}< ${basename(options.inputFile)}`;
      }
      const lines = planRunSubmission(spec, currentCwd, dialect);
      // Each rerun starts on a clean screen, so what's shown is this run's output.
      if (!created) {
        lines.unshift(clearScreenLine(dialect));
        leafTerminal(leafId)?.clear();
      }
      clearRunProblems();
      dock.start(spaceId, {
        leafId,
        file: filePath,
        label: spec.label,
        args: shownArgs,
        repeat: { args: options.args, inputFile: options.inputFile, selection: options.selection },
        command: lines[lines.length - 1],
        startedAt: Date.now(),
        pending: lines.length,
      });
      for (const line of lines) submitToLeaf(leafId, line);
      // A served page: give the server a moment to bind, then show the page.
      if (spec.openUrl) {
        const url = spec.openUrl;
        setTimeout(() => app().openPreview(url), 1500);
        // Live reload: saves under the served folder refresh the page.
        watchServedPage(new URL(url).origin, spec.cwd, leafId);
      }
    },
    [openRunTerminal, resolveRun],
  );
}
