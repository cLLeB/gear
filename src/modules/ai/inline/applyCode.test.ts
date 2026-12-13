import { describe, expect, it, vi } from "vitest";

vi.mock("@/modules/ai/lib/oneShot", () => ({ generateOneShot: vi.fn(), oneShotUnavailableReason: () => null }));
vi.mock("@/modules/editor/lib/activeEditor", () => ({ getActiveEditor: () => null }));
vi.mock("./inlineEdit", () => ({ applyAndReview: vi.fn() }));

import { applyPrompt, fileFromReply } from "./applyCode";

describe("apply a code block", () => {
  it("takes the file from the largest fenced block", () => {
    expect(fileFromReply("Here:\n```py\nx = 1\ny = 2\n```\nand a note ```sh\nls\n```")).toBe("x = 1\ny = 2\n");
    expect(fileFromReply("x = 1")).toBe("x = 1\n");
  });

  it("gives the model the file and the snippet", () => {
    const p = applyPrompt("sum.py", "python", "a = 1\n", "a = 2");
    expect(p).toContain("File: sum.py");
    expect(p).toContain("a = 1");
    expect(p).toContain("a = 2");
  });
});
