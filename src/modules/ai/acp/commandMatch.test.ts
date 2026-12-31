import { describe, expect, it, vi } from "vitest";

vi.mock("./store", () => ({}));

import { matchCommands, parallelTask, sendsAsTyped, sideQuestion } from "./commandMatch";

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

describe("/parallel in an agent's chat", () => {
  it("hands over the task, also over several lines", () => {
    expect(parallelTask("/parallel fix the build", [])).toBe("fix the build");
    expect(parallelTask("  /bg  write tests\nfor calc.py ", [])).toBe("write tests\nfor calc.py");
    expect(parallelTask("/parallel", [])).toBe("");
  });
  it("leaves other messages, and the agent's own command of that name, alone", () => {
    expect(parallelTask("/parallelize it", [])).toBeNull();
    expect(parallelTask("run /parallel now", [])).toBeNull();
    expect(parallelTask("/parallel go", [cmd("parallel")])).toBeNull();
  });
});

describe("/btw in an agent's chat", () => {
  it("takes the question, and leaves the agent's own /btw alone", () => {
    expect(sideQuestion("/btw why\nthat flag? ", [])).toBe("why\nthat flag?");
    expect(sideQuestion("/BTW", [])).toBe("");
    expect(sideQuestion("/btwx no", [])).toBeNull();
    expect(sideQuestion("/btw why", [cmd("btw")])).toBeNull();
  });
});
