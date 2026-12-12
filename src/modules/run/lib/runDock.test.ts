import { beforeEach, describe, expect, it } from "vitest";
import { addHistory, crashNote, formatExitCode, missingProgramHint, type RunRecord, runOutputText, useRunDock } from "./runDock";

describe("run history", () => {
  const run = (file: string, repeat?: RunRecord["repeat"], exitCode = 0): RunRecord => ({
    leafId: 1, file, label: "Python", command: "python x", startedAt: 0, status: "done", exitCode, durationMs: 10, pending: 0, missing: null, repeat,
  });

  it("keeps the newest first and one entry per file + options", () => {
    let h = addHistory([], run("/w/a.py"));
    h = addHistory(h, run("/w/b.py"));
    h = addHistory(h, run("/w/a.py", undefined, 1));
    expect(h.map((e) => [e.file, e.exitCode])).toEqual([["/w/a.py", 1], ["/w/b.py", 0]]);
  });

  it("treats the same file with another input as a separate entry", () => {
    let h = addHistory([], run("/w/sum.py", { inputFile: "/w/sum.1.in" }));
    h = addHistory(h, run("/w/sum.py", { inputFile: "/w/sum.2.in" }));
    expect(h).toHaveLength(2);
    expect(h[0].repeat?.inputFile).toBe("/w/sum.2.in");
  });

  it("caps the list", () => {
    let h: ReturnType<typeof addHistory> = [];
    for (let i = 0; i < 30; i++) h = addHistory(h, run(`/w/${i}.py`));
    expect(h).toHaveLength(20);
    expect(h[0].file).toBe("/w/29.py");
  });
});

describe("runOutputText", () => {
  const prompt = "PS C:\\w\\src>";
  it("keeps only what the program printed", () => {
    const buffer = [`${prompt} ..\\.venv\\Scripts\\python.exe sum.py`, "5", "", "done", prompt, ""].join("\r\n");
    expect(runOutputText(buffer, "..\\.venv\\Scripts\\python.exe sum.py")).toBe("5\n\ndone");
  });

  it("uses the last time the command was typed", () => {
    const buffer = ["$ node a.js", "old", "$ node a.js", "new", "$ "].join("\n");
    expect(runOutputText(buffer, "node a.js")).toBe("new");
  });

  it("falls back to everything when the command isn't in the buffer", () => {
    expect(runOutputText("  hello\n", "python x.py")).toBe("hello");
  });
});

const start = (pending: number) =>
  useRunDock.getState().start("s1", { leafId: 5, file: "/w/a.py", label: "Python", command: "python /w/a.py", startedAt: Date.now(), pending });

describe("run status", () => {
  beforeEach(() => useRunDock.setState({ runs: {}, open: false, maximized: false }));

  it("waits for the program itself, not the cd before it", () => {
    start(2);
    useRunDock.getState().commandFinished(5, 0, 3, "");
    expect(useRunDock.getState().runs.s1.status).toBe("running");
    useRunDock.getState().commandFinished(5, 1, 1200, "Traceback");
    expect(useRunDock.getState().runs.s1).toMatchObject({ status: "done", exitCode: 1, durationMs: 1200 });
  });

  it("ends the run when a setup line fails", () => {
    start(3);
    useRunDock.getState().commandFinished(5, 1, 3, "cd: no such directory");
    expect(useRunDock.getState().runs.s1).toMatchObject({ status: "done", exitCode: 1 });
  });

  it("ignores commands from other terminals", () => {
    start(1);
    useRunDock.getState().commandFinished(9, 0, 3, "");
    expect(useRunDock.getState().runs.s1.status).toBe("running");
  });

  it("keeps a stop as stopped when the shell reports afterwards", () => {
    start(1);
    useRunDock.getState().markStopping(5);
    useRunDock.getState().commandFinished(5, 130, 50, "");
    expect(useRunDock.getState().runs.s1.status).toBe("stopped");
  });

  it("settles without shell integration", () => {
    start(1);
    useRunDock.getState().settle(5);
    expect(useRunDock.getState().runs.s1).toMatchObject({ status: "done", exitCode: null });
  });
});

describe("missingProgramHint", () => {
  it("explains a missing interpreter from each shell's wording", () => {
    expect(missingProgramHint("python a.py", 127, "bash: python: command not found")).toMatch(/python\.org/);
    expect(
      missingProgramHint("gcc a.c -o .\\a.exe; if ($?) { .\\a.exe }", 1, "gcc : The term 'gcc' is not recognized as the name of a cmdlet"),
    ).toMatch(/C compiler/);
    expect(missingProgramHint("& \"C:/x y/node.exe\" a.js", 9009, "")).toMatch(/nodejs\.org/);
  });

  it("names unknown programs", () => {
    expect(missingProgramHint("zig run a.zig", 127, "")).toMatch(/“zig”/);
  });

  it("stays quiet for an ordinary failure", () => {
    expect(missingProgramHint("python a.py", 1, "ZeroDivisionError")).toBeNull();
  });
});

describe("crashNote", () => {
  it("explains crashes and signals but not ordinary failures", () => {
    expect(crashNote(1)).toBeNull();
    expect(crashNote(0)).toBeNull();
    expect(crashNote(null)).toBeNull();
    expect(crashNote(42)).toBeNull();
    expect(crashNote(139)).toMatch(/SIGSEGV/);
    expect(crashNote(-1073741819)).toMatch(/ACCESS_VIOLATION/);
    expect(crashNote(126)).toMatch(/not executable/);
  });

  it("shows Windows status codes in hex", () => {
    expect(formatExitCode(-1073741819)).toBe("0xC0000005");
    expect(formatExitCode(3221225725)).toBe("0xC00000FD");
    expect(formatExitCode(1)).toBe("1");
    expect(formatExitCode(139)).toBe("139");
  });
});
