import { describe, expect, it, vi } from "vitest";

vi.mock("./store", () => ({}));

import { matchCommands, sendsAsTyped } from "./commandMatch";

const cmd = (name: string, description = "") => ({ name, description });

describe("matchCommands", () => {
  it("ranks name prefixes, then names, then descriptions", () => {
    const list = [cmd("design", "Design review of the UI"), cmd("code-review", "Review a PR"), cmd("review", "Review changes"), cmd("init")];
    expect(matchCommands(list, "rev").map((c) => c.name)).toEqual(["review", "code-review", "design"]);
    expect(matchCommands(list, "").map((c) => c.name)).toEqual(["design", "code-review", "review", "init"]);
    expect(matchCommands(list, "zzz")).toEqual([]);
  });
});

describe("Enter on a typed command", () => {
  const items = [
    { kind: "agent", name: "compact" },
    { kind: "agent", name: "plugin-authoring" },
  ];
  it("sends a command typed in full, or one nothing is named like", () => {
    expect(sendsAsTyped("compact", "/compact", items)).toBe(true);
    // Matched only by a description: sent as typed, not swapped.
    expect(sendsAsTyped("status", "/status", items)).toBe(true);
  });
  it("completes a name being typed, and leaves longer messages to the picker", () => {
    expect(sendsAsTyped("comp", "/comp", items)).toBe(false);
    expect(sendsAsTyped("compact", "please /compact", items)).toBe(false);
    expect(sendsAsTyped("", "/", items)).toBe(false);
  });
});
