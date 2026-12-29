import { describe, expect, it } from "vitest";
import { readOutput, startedTask } from "./background";

describe("background commands", () => {
  it("knows a command was left running from Claude Code's tool response", () => {
    const update = { sessionUpdate: "tool_call_update", _meta: { claudeCode: { toolResponse: { stdout: "", backgroundTaskId: "bufeorslw", backgroundOutputPath: "C:\\Temp\\tasks\\bufeorslw.output" } } } };
    expect(startedTask(update)).toEqual({ id: "bufeorslw", path: "C:\\Temp\\tasks\\bufeorslw.output" });
    expect(startedTask({ sessionUpdate: "tool_call_update", _meta: { claudeCode: { toolResponse: { stdout: "hi" } } } })).toBeNull();
    expect(startedTask(null)).toBeNull();
  });

  it("reads whether it has ended from its output file", () => {
    expect(readOutput("bg-done\n\n[exited with code 0]\n")).toEqual({ exit: 0, last: "bg-done" });
    expect(readOutput("building…\nerror: boom\n[exited with code 2]")).toEqual({ exit: 2, last: "error: boom" });
    expect(readOutput("Local: http://localhost:5173/\n")).toEqual({ exit: null, last: "Local: http://localhost:5173/" });
    expect(readOutput("")).toEqual({ exit: null, last: "" });
  });
});
