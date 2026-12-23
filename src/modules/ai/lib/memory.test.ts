import { expect, it, vi } from "vitest";

vi.mock("./native", () => ({ native: {} }));
vi.mock("./transport", () => ({ forgetCachedRules: vi.fn() }));
import { addNote } from "./memory";

it("adds notes under one heading, once each", () => {
  const a = addNote("", "Use pnpm,\n not npm.")!;
  expect(a).toBe("## Remembered\n\n- Use pnpm, not npm.\n");
  const b = addNote(a, "Answer in French.")!;
  expect(b).toBe("## Remembered\n\n- Use pnpm, not npm.\n- Answer in French.\n");
  expect(addNote(b, "answer in french.")).toBeNull();
});

it("keeps the rest of the file and its line endings", () => {
  expect(addNote("# Rules\r\n\r\nText\r\n", "x y z")).toBe("# Rules\r\n\r\nText\r\n\r\n## Remembered\r\n\r\n- x y z\r\n");
  expect(addNote("## Remembered\n\n- one\n\n## Build\nmake\n", "two")).toBe("## Remembered\n\n- one\n- two\n\n## Build\nmake\n");
});
