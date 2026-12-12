import { beforeEach, describe, expect, it, vi } from "vitest";

const error = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => error(...a), info: vi.fn() } }));
vi.mock("@/modules/settings/useFeature", () => ({ getFeature: () => true }));
vi.mock("@/app/appBridge", () => ({ app: () => ({ activeTerminalLeaf: () => null, openFile: vi.fn() }) }));
vi.mock("@/modules/quick-pick", () => ({ quickPick: vi.fn() }));

import type { FinishedCommand } from "../lib/useTerminalSession";
import { handleProblemsForCommand } from "./terminalProblems";

const finished = (output: string, exitCode = 1): FinishedCommand => ({
  leafId: 1,
  command: "python loop.py",
  exitCode,
  durationMs: 10,
  output,
  cwd: "/w",
  finishedAt: 0,
  isPrivate: false,
});

const trace = (exc: string) => `Traceback (most recent call last):\n  File "/w/loop.py", line 4, in <module>\n    time.sleep(0.5)\n${exc}\n`;

describe("problem toast", () => {
  beforeEach(() => error.mockClear());

  it("reports a real exception", () => {
    handleProblemsForCommand(finished(trace("ZeroDivisionError: division by zero")));
    expect(error).toHaveBeenCalledOnce();
  });

  it("stays quiet when the user interrupted the program", () => {
    handleProblemsForCommand(finished(trace("KeyboardInterrupt")));
    expect(error).not.toHaveBeenCalled();
  });
});
