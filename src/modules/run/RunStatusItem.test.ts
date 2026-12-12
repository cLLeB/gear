import { describe, expect, it } from "vitest";
import type { RunRecord } from "./lib/runDock";
import { latestRun, runStatusText } from "./RunStatusItem";

const run = (over: Partial<RunRecord>): RunRecord => ({
  leafId: 1, file: "/w/app.py", label: "Python", command: "python app.py", startedAt: 1000, status: "done", exitCode: 0, durationMs: 5, pending: 0, missing: null, ...over,
});

describe("run status item", () => {
  it("shows the latest run across spaces", () => {
    expect(latestRun({ a: run({ startedAt: 5 }), b: run({ startedAt: 9, file: "/w/b.py" }) })?.file).toBe("/w/b.py");
    expect(latestRun({})).toBeNull();
  });

  it("describes each state", () => {
    expect(runStatusText(run({ status: "running" }), 13_400)).toEqual({ text: "▶ app.py · 12s", tone: "busy" });
    expect(runStatusText(run({}), 0).tone).toBe("ok");
    expect(runStatusText(run({ exitCode: 2 }), 0)).toEqual({ text: "✗ app.py · exit 2", tone: "bad" });
    expect(runStatusText(run({ status: "stopped" }), 0).tone).toBe("muted");
  });
});
