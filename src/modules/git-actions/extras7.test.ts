import { describe, expect, it } from "vitest";
import { bigBlobs, bumpFor, humanBytes, nextVersion, parseDeletions } from "./extras7";

describe("parseDeletions", () => {
  it("lists deleted paths with the commit that removed them, latest first", () => {
    const out = "\x1ea1\x1f2026-12-01\x1fremove old\n\nold/a.py\nold/b.py\n\x1eb2\x1f2026-11-01\x1fdrop a again\n\nold/a.py\nREADME.txt\n";
    expect(parseDeletions(out)).toEqual([
      { path: "old/a.py", sha: "a1", date: "2026-12-01", subject: "remove old" },
      { path: "old/b.py", sha: "a1", date: "2026-12-01", subject: "remove old" },
      { path: "README.txt", sha: "b2", date: "2026-11-01", subject: "drop a again" },
    ]);
  });
});

describe("bigBlobs", () => {
  it("keeps blobs over the limit, largest first, once per path", () => {
    const out = ["commit 250 ", "tree 90 ", "blob 120000000 data/big.bin", "blob 10 src/a.ts", "blob 60000000 data/big.bin", "blob 55000000 video.mp4"].join("\n");
    expect(bigBlobs(out, 50_000_000)).toEqual([
      { path: "data/big.bin", size: 120000000 },
      { path: "video.mp4", size: 55000000 },
    ]);
  });
});

describe("release versions", () => {
  const e = (subject: string, body = "") => ({ sha: "x", subject, body });

  it("bumps by conventional commits", () => {
    expect(bumpFor([e("fix: a"), e("docs: b")])).toBe("patch");
    expect(bumpFor([e("fix: a"), e("feat(ui): b")])).toBe("minor");
    expect(bumpFor([e("feat!: a")])).toBe("major");
    expect(bumpFor([e("refactor: a", "BREAKING CHANGE: gone")])).toBe("major");
  });

  it("computes the next version and keeps the v prefix", () => {
    expect(nextVersion("v1.4.2", "patch")).toBe("v1.4.3");
    expect(nextVersion("1.4.2", "minor")).toBe("1.5.0");
    expect(nextVersion("v1.4.2", "major")).toBe("v2.0.0");
  });

  it("treats breaking changes before 1.0 as minor", () => {
    expect(nextVersion("v0.3.1", "major")).toBe("v0.4.0");
  });

  it("starts a first release and rejects non-version tags", () => {
    expect(nextVersion(null, "minor")).toBe("v0.1.0");
    expect(nextVersion("release-2024", "patch")).toBeNull();
  });
});

describe("humanBytes", () => {
  it("formats sizes", () => {
    expect(humanBytes(120_000_000)).toBe("114.4 MB");
    expect(humanBytes(2048)).toBe("2 KB");
  });
});
