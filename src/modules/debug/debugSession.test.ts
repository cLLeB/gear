import { describe, expect, it } from "vitest";
import { pausedText } from "./debugSession";

describe("why the program stopped", () => {
  it("is said once", () => {
    // js-debug: reason "breakpoint", description "Paused on breakpoint".
    expect(pausedText("breakpoint", "Paused on breakpoint")).toBe("Paused on breakpoint");
    expect(pausedText("exception", "Paused on exception")).toBe("Paused on exception");
    expect(pausedText("step", "step")).toBe("Paused on step");
  });
  it("keeps a description that adds something", () => {
    expect(pausedText("exception", "TypeError: x is undefined")).toBe("Paused on exception — TypeError: x is undefined");
    expect(pausedText("breakpoint", null)).toBe("Paused on breakpoint");
    expect(pausedText(null, null)).toBe("Paused");
  });
});
