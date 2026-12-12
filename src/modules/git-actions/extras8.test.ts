import { describe, expect, it } from "vitest";
import { eolProblems, parseEol, parseUnpushed, repoNameFor } from "./extras8";

describe("parseUnpushed", () => {
  it("finds branches ahead, without upstream, or with a deleted upstream", () => {
    const out = ["main\torigin/main\t", "feat/a\torigin/feat/a\tahead 2", "feat/b\torigin/feat/b\tahead 1, behind 3", "local\t\t", "old\torigin/old\tgone", "behind\torigin/behind\tbehind 4"].join("\r\n");
    expect(parseUnpushed(out)).toEqual([
      { name: "feat/a", upstream: "origin/feat/a", ahead: 2, gone: false },
      { name: "feat/b", upstream: "origin/feat/b", ahead: 1, gone: false },
      { name: "local", upstream: null, ahead: null, gone: false },
      { name: "old", upstream: "origin/old", ahead: null, gone: true },
    ]);
  });
});

describe("line endings", () => {
  const out = [
    "i/lf    w/lf    attr/text=auto        \tsrc/a.ts",
    "i/crlf  w/crlf  attr/                 \tscripts/run.sh",
    "i/mixed w/mixed attr/                 \tdocs/notes file.md",
    "i/-text w/-text attr/                 \tlogo.png",
  ].join("\n");

  it("parses ls-files --eol", () => {
    expect(parseEol(out)[1]).toEqual({ path: "scripts/run.sh", index: "crlf", worktree: "crlf", attr: "" });
    expect(parseEol(out)[2].path).toBe("docs/notes file.md");
  });

  it("flags files stored with CRLF or mixed endings, not binaries", () => {
    expect(eolProblems(parseEol(out)).map((e) => e.path)).toEqual(["scripts/run.sh", "docs/notes file.md"]);
  });
});

describe("repoNameFor", () => {
  it("makes a GitHub-friendly name", () => {
    expect(repoNameFor("C:\\Users\\me\\My Project (v2)")).toBe("My-Project-v2");
    expect(repoNameFor("/home/me/.config/")).toBe("config");
    expect(repoNameFor("/")).toBe("my-project");
  });
});
