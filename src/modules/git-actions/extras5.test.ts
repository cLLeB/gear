import { describe, expect, it } from "vitest";
import { buildChangelog, parseLogRecords, parseMergeTree } from "./extras5";

const TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

describe("parseMergeTree", () => {
  it("reads a clean merge", () => {
    expect(parseMergeTree(`${TREE}\n`, 0)).toEqual({ clean: true, tree: TREE, conflicts: [] });
  });

  it("lists conflicted files once each", () => {
    expect(parseMergeTree(`${TREE}\r\nsrc/a.ts\r\nsrc/a.ts\r\nREADME.md\r\n`, 1)).toEqual({ clean: false, tree: TREE, conflicts: ["src/a.ts", "README.md"] });
  });

  it("gives up on errors and old git", () => {
    expect(parseMergeTree("", 128)).toBeNull();
    expect(parseMergeTree("usage: git merge-tree [--write-tree]", 1)).toBeNull();
  });
});

describe("buildChangelog", () => {
  const e = (sha: string, subject: string, body = "") => ({ sha, subject, body });

  it("groups conventional commits and keeps scopes", () => {
    const md = buildChangelog([e("a1", "feat(run): panel under the editor"), e("b2", "fix: crash on start"), e("c3", "chore: bump deps"), e("d4", "Update README")], "v1.2.0");
    expect(md).toBe(
      [
        "## v1.2.0",
        "",
        "### Features",
        "",
        "- **run:** panel under the editor (a1)",
        "",
        "### Bug fixes",
        "",
        "- crash on start (b2)",
        "",
        "### Other changes",
        "",
        "- Update README (d4)",
        "",
      ].join("\n"),
    );
  });

  it("calls out breaking changes from ! or the footer", () => {
    const md = buildChangelog([e("a1", "feat!: drop Node 18"), e("b2", "refactor(api): rename", "BREAKING CHANGE: renamed x")], "Next");
    expect(md).toContain("### Breaking changes\n\n- drop Node 18 (a1)\n- **api:** rename (b2)");
    expect(md).toContain("### Refactoring");
  });

  it("shows maintenance only when there is nothing else", () => {
    expect(buildChangelog([e("a1", "ci: cache")], "x")).toContain("### Maintenance");
    expect(buildChangelog([], "x")).toContain("No changes.");
  });
});

describe("parseLogRecords", () => {
  it("splits records and fields", () => {
    const out = "a1\x1ffeat: x\x1fbody line\x1e\nb2\x1ffix: y\x1f\x1e\n";
    expect(parseLogRecords(out)).toEqual([
      { sha: "a1", subject: "feat: x", body: "body line" },
      { sha: "b2", subject: "fix: y", body: "" },
    ]);
  });
});
