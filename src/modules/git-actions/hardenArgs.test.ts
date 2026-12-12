import { describe, expect, it } from "vitest";
import { hardenGitArgs } from "./hardenArgs";

describe("hardenGitArgs", () => {
  it("turns fsmonitor off for every subcommand", () => {
    expect(hardenGitArgs(["status", "--porcelain"])).toEqual(["-c", "core.fsmonitor=", "status", "--porcelain"]);
    expect(hardenGitArgs(["commit", "-m", "x"])).toEqual(["-c", "core.fsmonitor=", "commit", "-m", "x"]);
  });

  it("keeps external diff and textconv out of patch reads", () => {
    expect(hardenGitArgs(["diff", "--cached"])).toEqual(["-c", "core.fsmonitor=", "diff", "--no-ext-diff", "--no-textconv", "--cached"]);
    expect(hardenGitArgs(["log", "-L1,2:a.ts"])).toEqual(["-c", "core.fsmonitor=", "log", "--no-ext-diff", "--no-textconv", "-L1,2:a.ts"]);
    expect(hardenGitArgs(["stash", "show", "-p"])).toEqual(["-c", "core.fsmonitor=", "stash", "show", "--no-ext-diff", "--no-textconv", "-p"]);
  });

  it("gives blame textconv off only", () => {
    expect(hardenGitArgs(["blame", "--porcelain", "a"])).toEqual(["-c", "core.fsmonitor=", "blame", "--no-textconv", "--porcelain", "a"]);
  });

  it("does not repeat flags or mistake option values for the subcommand", () => {
    expect(hardenGitArgs(["-C", "log", "show", "--no-ext-diff", "x"])).toEqual(["-C", "log", "-c", "core.fsmonitor=", "show", "--no-textconv", "--no-ext-diff", "x"]);
    expect(hardenGitArgs(["stash", "push"])).toEqual(["-c", "core.fsmonitor=", "stash", "push"]);
  });

  it("leaves option-only calls alone", () => {
    expect(hardenGitArgs(["--version"])).toEqual(["--version"]);
  });
});
