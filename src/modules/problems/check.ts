// Check the whole project: run its type checker, linter or compiler and read
// the problems out of what it prints.

import { create } from "zustand";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { checkOutput, detectChecks } from "@/modules/ai/lib/checkCommands";
import { native } from "@/modules/ai/lib/native";
import { openTextViewer } from "@/modules/compare/CompareDialog";
import { quickPickWithCustom } from "@/modules/quick-pick/store";
import { matchProblems, type Problem as Matched, resolveProblemPath } from "@/modules/terminal/features/problemMatchers";
import { fileKey, type Problem, setReport, useProblems } from "./store";

const KEY = "gear.problems.check";
const TIMEOUT_SECS = 600;

export const useProjectCheck = create<{ running: string | null }>(() => ({ running: null }));

function saved(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export const checkCommandFor = (root: string | null): string | null => (root ? (saved()[fileKey(root)] ?? null) : null);

export const toProblems = (list: readonly Matched[], cwd: string | null): Problem[] =>
  list.map((p) => ({ path: resolveProblemPath(p.file, cwd), line: p.line, column: p.column ?? 1, severity: p.severity, message: p.message, source: p.source }));

export async function chooseProjectCheck(): Promise<string | null> {
  const root = app().workspaceRoot();
  if (!root) return toast.error("Open a project folder first"), null;
  const names = (await native.readDir(root).catch(() => [])).map((e) => e.name);
  const pkg = names.includes("package.json") ? await native.readFile(`${root}/package.json`).then((r) => (r.kind === "text" ? r.content : null), () => null) : null;
  const now = checkCommandFor(root);
  // Tests are a different question from "does it compile and lint".
  const found = detectChecks(names, pkg).filter((c) => !/\btest\b|\bpytest\b/.test(c.command));
  const r = await quickPickWithCustom(
    found.map((c) => ({ label: c.command, description: c.command === now ? "in use" : undefined, detail: c.why, value: c.command })),
    { title: "Check the project with…", placeholder: "Pick a command, or type your own" },
  );
  if (!r) return null;
  const command = ("custom" in r ? r.custom : r.value).trim();
  if (!command) return null;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...saved(), [fileKey(root)]: command }));
  } catch {
    /* this time only */
  }
  return command;
}

export async function checkProject(pick = false): Promise<void> {
  if (useProjectCheck.getState().running) return;
  const root = app().workspaceRoot();
  const command = (pick ? null : checkCommandFor(root)) ?? (await chooseProjectCheck());
  if (!root || !command) return;
  useProjectCheck.setState({ running: command });
  try {
    const r = await native.runCommand(command, root, TIMEOUT_SECS);
    const problems = toProblems(matchProblems(`${r.stdout}\n${r.stderr}`), root);
    setReport({ id: "check", label: command, problems });
    const output = checkOutput(r.stdout, r.stderr, 200_000);
    const show = { label: "Output", onClick: () => openTextViewer(command, output) };
    if (r.timed_out) toast.error(`${command} was stopped after ${TIMEOUT_SECS / 60} minutes`, { action: show });
    else if (r.exit_code === 0 && !problems.length) toast.success("No problems found", { description: command });
    else if (!problems.length) toast.error(`${command} failed, but Gear found no file and line in its output`, { action: show });
    showProblems();
  } catch (e) {
    toast.error(`Couldn't run ${command}`, { description: e instanceof Error ? e.message : String(e) });
  } finally {
    useProjectCheck.setState({ running: null });
  }
}

export const showProblems = () => window.dispatchEvent(new CustomEvent("gear:show-problems-panel"));

const KEEP = 5;
/** A command finished in a terminal: failures are listed until it passes. */
export function reportCommand(command: string, cwd: string | null, exitCode: number | null, found: readonly Matched[]): void {
  const id = `cmd:${cwd ?? ""}:${command}`;
  setReport({ id, label: command, problems: exitCode === 0 || exitCode === null ? [] : toProblems(found, cwd) });
  const old = useProblems.getState().reports.filter((r) => r.id.startsWith("cmd:")).slice(0, -KEEP);
  for (const r of old) setReport({ ...r, problems: [] });
}

export const PROBLEM_ACTIONS = [
  { id: "problems.show", label: "Problems: Show every error and warning", keywords: ["errors", "warnings", "diagnostics", "lint", "panel", "list"], run: showProblems },
  { id: "problems.check", label: "Problems: Check the whole project", keywords: ["type check", "typecheck", "tsc", "eslint", "cargo check", "lint", "compile", "errors"], run: () => void checkProject() },
  { id: "problems.checkWith", label: "Problems: Check the project with another command…", keywords: ["type check", "lint", "command", "configure"], run: () => void checkProject(true) },
];
