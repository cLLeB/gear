import { describe, expect, it } from "vitest";
import { markersByFile, parseLocalFlags, parseMarkerHits, publicKeys, sshSigningConfig } from "./extras6";

describe("parseLocalFlags", () => {
  it("finds skip-worktree and assume-unchanged files", () => {
    const out = "H src/a.ts\r\nS config/local.json\nh .env.example\nH README.md\n";
    expect(parseLocalFlags(out)).toEqual([
      { path: "config/local.json", kind: "skip-worktree" },
      { path: ".env.example", kind: "assume-unchanged" },
    ]);
  });
});

describe("conflict markers", () => {
  it("parses git grep output and groups by file", () => {
    const hits = parseMarkerHits("src/a.ts:10:<<<<<<< HEAD\nsrc/a.ts:14:>>>>>>> main\nb c.md:3:<<<<<<< ours\n");
    expect(hits[0]).toEqual({ file: "src/a.ts", line: 10, text: "<<<<<<< HEAD" });
    expect(markersByFile(hits)).toEqual([
      { file: "src/a.ts", line: 10, count: 2 },
      { file: "b c.md", line: 3, count: 1 },
    ]);
  });

  it("keeps colons inside the text", () => {
    expect(parseMarkerHits("x.ts:2:>>>>>>> feat: y")[0].text).toBe(">>>>>>> feat: y");
  });
});

describe("signing", () => {
  it("configures SSH signing for commits and tags", () => {
    expect(sshSigningConfig("C:\\Users\\me\\.ssh\\id_ed25519.pub")).toEqual([
      ["gpg.format", "ssh"],
      ["user.signingkey", "C:/Users/me/.ssh/id_ed25519.pub"],
      ["commit.gpgsign", "true"],
      ["tag.gpgsign", "true"],
    ]);
  });

  it("lists public keys, ed25519 first", () => {
    expect(publicKeys(["id_rsa", "id_rsa.pub", "known_hosts", "id_ed25519.pub", "config"])).toEqual(["id_ed25519.pub", "id_rsa.pub"]);
  });
});
