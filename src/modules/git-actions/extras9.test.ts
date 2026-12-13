import { describe, expect, it } from "vitest";
import { cloneDirName, cloneUrl, lastIntegration, parseNameStatus } from "./extras9";

describe("cloneUrl", () => {
  it("keeps real URLs and scp addresses", () => {
    expect(cloneUrl("https://gitlab.com/a/b.git")).toBe("https://gitlab.com/a/b.git");
    expect(cloneUrl("git@github.com:cLLeB/gear.git")).toBe("git@github.com:cLLeB/gear.git");
  });
  it("reads owner/repo as GitHub", () => {
    expect(cloneUrl("cLLeB/gear")).toBe("https://github.com/cLLeB/gear.git");
    expect(cloneUrl("github.com/cLLeB/gear/")).toBe("https://github.com/cLLeB/gear.git");
  });
  it("rejects nonsense", () => {
    expect(cloneUrl("just words")).toBeNull();
    expect(cloneUrl("")).toBeNull();
  });
});

describe("cloneDirName", () => {
  it("is the folder git clone makes", () => {
    expect(cloneDirName("https://github.com/cLLeB/gear.git")).toBe("gear");
    expect(cloneDirName("git@github.com:a/b-c.git")).toBe("b-c");
  });
});

describe("lastIntegration", () => {
  it("finds a fast-forward or merge pull and the HEAD before it", () => {
    const reflog = ["c3\tcommit: local", "b2\tpull: Fast-forward", "a1\tcommit: earlier"].join("\n").replace(/(\w\d)\t/g, (_m, s) => `${s}aaaa\t`);
    expect(lastIntegration(reflog)).toEqual({ after: "b2aaaa", before: "a1aaaa", action: "pull" });
  });

  it("handles pull --rebase by looking past its picks", () => {
    const reflog = [
      "d4aaaa\tpull --rebase (finish): returning to refs/heads/main",
      "c3aaaa\tpull --rebase (pick): mine",
      "b2aaaa\tpull --rebase (start): checkout abc",
      "a1aaaa\tcommit: mine",
    ].join("\n");
    expect(lastIntegration(reflog)).toEqual({ after: "d4aaaa", before: "a1aaaa", action: "pull --rebase (finish)" });
  });

  it("finds merges and returns null when there are none", () => {
    expect(lastIntegration("e5aaaa\tmerge feature: Merge made by the 'ort' strategy.\nd4aaaa\tcheckout: x")?.action).toBe("merge feature");
    expect(lastIntegration("a1aaaa\tcommit: x\n")).toBeNull();
  });
});

describe("parseNameStatus", () => {
  it("reads adds, edits and renames", () => {
    expect(parseNameStatus("M\tsrc/a.ts\nR096\told.md\tnew.md\nA\tb.ts\n")).toEqual([
      { status: "M", path: "src/a.ts" },
      { status: "R", path: "new.md", oldPath: "old.md" },
      { status: "A", path: "b.ts" },
    ]);
  });
});
