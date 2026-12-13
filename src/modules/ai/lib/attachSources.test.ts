import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/appBridge", () => ({ app: () => ({ tabs: () => [] }) }));
vi.mock("@/modules/terminal/lib/useTerminalSession", () => ({ serializeLeaf: () => null }));
vi.mock("@/modules/terminal", () => ({ leafIds: () => [], lastFinishedCommand: () => null }));
vi.mock("@/modules/git-actions/gitCli", () => ({ git: vi.fn(), currentRepoRoot: async () => null }));

import { lastTerminalOutput, runPanelOutput, tail, uncommittedDiff } from "./attachSources";

describe("attach sources", () => {
  it("keeps the end of long output, where errors are", () => {
    expect(tail("short")).toBe("short");
    const t = tail("a".repeat(50) + "ERROR", 10);
    expect(t.endsWith("aaaaaERROR")).toBe(true);
    expect(t).toMatch(/^… \(45 earlier characters left out\)/);
  });

  it("masks tokens before output goes to a model", () => {
    const out = tail(`pushing with ghp_${"a".repeat(36)}\nfailed`);
    expect(out).not.toContain("ghp_");
    expect(out).toContain("<REDACTED:github-token>");
  });

  it("returns nothing when there is nothing to attach", async () => {
    expect(lastTerminalOutput()).toBeNull();
    expect(runPanelOutput()).toBeNull();
    expect(await uncommittedDiff()).toBeNull();
  });
});
