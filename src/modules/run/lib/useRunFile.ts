/**
 * Imperative shell over the pure run planners: work out which config applies,
 * clear the trust gate if the project supplied it, bring up the space's Run
 * terminal in the Run panel under the editor, and type it in. Everything
 * decidable without a PTY lives in `resolve.ts` / `plan.ts` / `trust.ts` /
 * `interpreter.ts`; this file only sequences.
 */

import { invoke } from "@tauri-apps/api/core";
import { useCallback } from "react";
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
import { type InterpreterProbe, pythonInterpreter, relativePath } from "./interpreter";
import { clearScreenLine, planRunSubmission, shellDialect } from "./plan";
import { resolveRunSpec } from "./resolve";
import { getRunArgs, withArgs } from "./runArgs";
import { useRunDock } from "./runDock";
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
  let command = spec.command;
  if (spec.configId === "python") {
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

export type RunFileOptions = {
  /** Program arguments; omitted means the ones remembered for this file. */
  args?: string;
};

export type RunFile = (filePath: string, options?: RunFileOptions) => Promise<void>;

export function useRunFile(opts: {
  openRunTerminal: OpenRunTerminal;
  workspaceRoot: string | null;
  onUnsupported?: (message: string) => void;
  requestTrust?: TrustPrompt;
}): RunFile {
  const { openRunTerminal, workspaceRoot, onUnsupported, requestTrust } = opts;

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
      });
      if (!resolved) {
        onUnsupported?.(`No run command for ${basename(filePath)}`);
        return;
      }
      const prepared = await preparePreset(resolved, filePath, workspaceRoot);
      const args = options.args ?? getRunArgs(filePath);
      const spec = { ...prepared, command: withArgs(prepared.command, args) };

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
      const lines = planRunSubmission(spec, currentCwd, dialect);
      // Each rerun starts on a clean screen, so what's shown is this run's output.
      if (!created) {
        lines.unshift(clearScreenLine(dialect));
        leafTerminal(leafId)?.clear();
      }
      dock.start(spaceId, {
        leafId,
        file: filePath,
        label: spec.label,
        args,
        command: lines[lines.length - 1],
        startedAt: Date.now(),
        pending: lines.length,
      });
      for (const line of lines) submitToLeaf(leafId, line);
    },
    [openRunTerminal, workspaceRoot, onUnsupported, requestTrust],
  );
}
