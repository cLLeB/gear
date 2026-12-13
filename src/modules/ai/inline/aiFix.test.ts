import { describe, expect, it, vi } from "vitest";

vi.mock("./inlineEdit", () => ({ openInlineEdit: vi.fn(), submitInlineEdit: vi.fn() }));
vi.mock("@/modules/editor/lib/activeEditor", () => ({ getActiveEditor: () => null }));

import { fixInstruction, withAiFix } from "./aiFix";

describe("Fix with AI", () => {
  it("adds the action to errors and warnings only, once", () => {
    const out = withAiFix([
      { from: 0, to: 1, severity: "error", message: "x" },
      { from: 0, to: 1, severity: "info", message: "y" },
      { from: 0, to: 1, severity: "warning", message: "z", actions: [{ name: "Quick fix", apply: () => {} }] },
    ]);
    expect(out[0].actions?.map((a) => a.name)).toEqual(["Fix with AI"]);
    expect(out[1].actions).toBeUndefined();
    expect(out[2].actions?.map((a) => a.name)).toEqual(["Quick fix", "Fix with AI"]);
    expect(withAiFix(out)[0].actions).toHaveLength(1);
  });

  it("tells the model what is wrong", () => {
    expect(fixInstruction({ severity: "error", message: " name 'consol' is not defined ", source: "last run (python)" })).toBe("Fix this error (from last run (python)): name 'consol' is not defined");
  });
});
