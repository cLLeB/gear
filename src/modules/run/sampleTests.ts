// "Run: Test this file against its sample cases": run the program once per
// input file, compare what it prints with the expected output, and show which
// cases pass. A failed case opens as a diff.

import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { IS_WINDOWS } from "@/lib/platform";
import { basename, dirname, extname } from "@/lib/toolkit/pathUtils";
import { native } from "@/modules/ai/lib/native";
import { openCompare } from "@/modules/compare/CompareDialog";
import { quickPick } from "@/modules/quick-pick";
import { oneShotCommand } from "./lib/plan";
import { activeFilePath } from "./lib/activeFile";
import { findSampleCases, judge, SAMPLE_DIRS, type SampleCase, type Verdict } from "./lib/samples";

const CASE_TIMEOUT_SECS = 20;

type CommandOutput = { stdout: string; stderr: string; exit_code: number | null; timed_out: boolean; truncated: boolean };

type CaseResult = {
  sample: SampleCase;
  verdict: Verdict | { kind: "timeout" } | { kind: "crash"; code: number | null; stderr: string };
  actual: string;
  expected: string | null;
  ms: number;
};

async function readText(path: string): Promise<string | null> {
  try {
    const r = await native.readFile(path);
    return r.kind === "text" ? r.content : null;
  } catch {
    return null;
  }
}

async function listSampleNames(dir: string): Promise<string[]> {
  const top = await native.readDirAll(dir).catch(() => []);
  const names = top.filter((e) => e.kind !== "dir").map((e) => e.name);
  const subdirs = top.filter((e) => e.kind === "dir" && SAMPLE_DIRS.includes(e.name.toLowerCase()));
  for (const sub of subdirs) {
    const inner = await native.readDirAll(`${dir}/${sub.name}`).catch(() => []);
    for (const e of inner) if (e.kind !== "dir") names.push(`${sub.name}/${e.name}`);
  }
  return names;
}

function describe(r: CaseResult): { mark: string; detail: string } {
  const time = `${r.ms} ms`;
  switch (r.verdict.kind) {
    case "pass":
      return { mark: "✓", detail: time };
    case "fail":
      return { mark: "✗", detail: `line ${r.verdict.line}: expected “${r.verdict.expected}”, got “${r.verdict.actual}” · ${time}` };
    case "noExpected":
      return { mark: "•", detail: `no expected output to compare · ${time}` };
    case "timeout":
      return { mark: "⏱", detail: `still running after ${CASE_TIMEOUT_SECS} s` };
    case "crash":
      return { mark: "✗", detail: `exited ${r.verdict.code ?? "?"}${r.verdict.stderr ? `: ${r.verdict.stderr}` : ""}` };
  }
}

export async function testAgainstSamples(): Promise<void> {
  const path = activeFilePath();
  if (!path) return void toast.error("Open the program you want to test first");
  const dir = dirname(path);
  const stem = basename(path, extname(path));
  const cases = findSampleCases(stem, await listSampleNames(dir));
  if (cases.length === 0) {
    toast.info(`No sample cases for ${basename(path)}`, {
      description: `Add ${stem}.in with ${stem}.out next to it (or ${stem}.1.in/${stem}.1.out, input.txt/output.txt, or tests/*.in/*.out).`,
    });
    return;
  }
  await app().saveActiveEditor();
  const spec = await app().resolveRun(path);
  if (!spec) return;
  const command = oneShotCommand(spec, IS_WINDOWS ? "powershell" : "posix");

  const progress = toast.loading(`Testing ${basename(path)}: 0/${cases.length}`);
  const results: CaseResult[] = [];
  try {
    for (const sample of cases) {
      const started = performance.now();
      const out = await invoke<CommandOutput>("shell_run_with_input", {
        command,
        cwd: spec.cwd,
        inputPath: `${dir}/${sample.input}`,
        timeoutSecs: CASE_TIMEOUT_SECS,
      });
      const ms = Math.round(performance.now() - started);
      const expected = sample.expected ? await readText(`${dir}/${sample.expected}`) : null;
      let verdict: CaseResult["verdict"];
      if (out.timed_out) verdict = { kind: "timeout" };
      else if (out.exit_code !== 0 && expected !== null && judge(out.stdout, expected).kind !== "pass")
        verdict = { kind: "crash", code: out.exit_code, stderr: out.stderr.trim().split(/\r?\n/).pop()?.slice(0, 120) ?? "" };
      else verdict = judge(out.stdout, expected);
      results.push({ sample, verdict, actual: out.stdout, expected, ms });
      toast.loading(`Testing ${basename(path)}: ${results.length}/${cases.length}`, { id: progress });
    }
  } catch (e) {
    toast.error("Could not run the sample cases", { id: progress, description: String(e) });
    return;
  }

  const judged = results.filter((r) => r.verdict.kind !== "noExpected");
  const passed = judged.filter((r) => r.verdict.kind === "pass").length;
  const allPass = judged.length > 0 && passed === judged.length;
  const summary = judged.length ? `${passed}/${judged.length} sample cases passed` : `Ran ${results.length} inputs`;
  if (allPass) toast.success(summary, { id: progress });
  else toast.dismiss(progress);

  const pick = await quickPick(
    results.map((r) => {
      const { mark, detail } = describe(r);
      return { label: `${mark} ${r.sample.name}`, description: detail, value: r };
    }),
    { title: `${basename(path)} — ${summary}` },
  );
  if (!pick) return;
  if (pick.expected !== null && pick.verdict.kind !== "pass") {
    openCompare({
      title: `${pick.sample.name}: expected vs. actual`,
      originalLabel: `Expected (${pick.sample.expected})`,
      modifiedLabel: "Your program printed",
      original: pick.expected,
      modified: pick.actual,
    });
  } else {
    openCompare({
      title: `${pick.sample.name}: output`,
      originalLabel: "",
      modifiedLabel: "Your program printed",
      original: "",
      modified: pick.actual,
      viewOnly: true,
    });
  }
}
