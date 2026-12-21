import { describe, expect, it, vi } from "vitest";

vi.mock("./agent", () => ({ runAgentStream: vi.fn() }));
vi.mock("./native", () => ({ native: { readFile: vi.fn() } }));

import { combineRules } from "./transport";

describe("project rules", () => {
  it("combines AGENTS.md, CLAUDE.md and personal rules with headings", () => {
    expect(
      combineRules([
        { name: "AGENTS.md", content: "Use pnpm.\n" },
        { name: "CLAUDE.md", content: null },
        { name: "~/.gear/AGENTS.md", content: "Answer briefly." },
      ]),
    ).toBe("### AGENTS.md\nUse pnpm.\n\n### ~/.gear/AGENTS.md\nAnswer briefly.");
  });

  it("skips pointer files and copies", () => {
    expect(
      combineRules([
        { name: "AGENTS.md", content: "Run   tests\nwith vitest." },
        { name: "CLAUDE.md", content: "@AGENTS.md\n" },
        { name: "GEAR.md", content: "Run tests with vitest." },
      ]),
    ).toBe("### AGENTS.md\nRun   tests\nwith vitest.");
  });

  it("returns null when there is nothing, and caps very long rules", () => {
    expect(combineRules([{ name: "AGENTS.md", content: "  " }])).toBeNull();
    expect(combineRules([{ name: "A", content: "x".repeat(100) }], 50)).toMatch(/\[…truncated\]$/);
  });
});
