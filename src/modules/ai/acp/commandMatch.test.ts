import { describe, expect, it, vi } from "vitest";

vi.mock("./store", () => ({}));

import { matchCommands } from "./commandMatch";

const cmd = (name: string, description = "") => ({ name, description });

describe("matchCommands", () => {
  it("ranks name prefixes, then names, then descriptions", () => {
    const list = [cmd("design", "Design review of the UI"), cmd("code-review", "Review a PR"), cmd("review", "Review changes"), cmd("init")];
    expect(matchCommands(list, "rev").map((c) => c.name)).toEqual(["review", "code-review", "design"]);
    expect(matchCommands(list, "").map((c) => c.name)).toEqual(["design", "code-review", "review", "init"]);
    expect(matchCommands(list, "zzz")).toEqual([]);
  });
});
