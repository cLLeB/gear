import { describe, expect, it, vi } from "vitest";

vi.mock("@/modules/ai/lib/oneShot", () => ({ generateOneShot: vi.fn(), oneShotUnavailableReason: () => null }));
vi.mock("@/modules/git-actions/gitCli", () => ({ currentRepoRoot: vi.fn(), git: vi.fn() }));
vi.mock("@/modules/quick-pick/store", () => ({ inputBox: vi.fn() }));
vi.mock("@/modules/source-control/useSourceControlPanel", () => ({ COMMIT_MESSAGE_SYSTEM_PROMPT: "", cleanCommitMessage: (s: string) => s, isValidCommitMessage: () => true }));

import { commitPrompt, relativeToRepo } from "./commitChanges";

describe("committing the agent's changes", () => {
  it("keeps only files inside the repository, relative to it", () => {
    expect(relativeToRepo("C:\\w\\proj", ["C:\\w\\proj\\src\\a.py", "c:/w/proj/b.py", "C:\\elsewhere\\c.py", "C:\\w\\project2\\d.py"])).toEqual(["src/a.py", "b.py"]);
  });

  it("lists the files and the diff for the message", () => {
    const p = commitPrompt(["src/a.py"], "+x = 1");
    expect(p).toContain("- src/a.py");
    expect(p).toContain("+x = 1");
  });
});
