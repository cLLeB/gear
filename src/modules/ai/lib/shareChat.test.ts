import { expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
const { shareable } = await import("./shareChat");

it("blanks out keys and the home folder, and leaves Gear's own notes out", () => {
  const key = `sk-ant-${"a1".repeat(20)}`;
  const { text, hidden } = shareable(
    [
      { id: "1", role: "user", parts: [{ type: "text", text: `<note>internal</note>\n\nuse ${key} in C:\\Users\\ann\\code and C:/Users/ann/x` }] },
      { id: "2", role: "assistant", parts: [{ type: "text", text: "done" }] },
    ] as never,
    "T",
    "C:\\Users\\ann",
  );
  expect(text).not.toContain(key);
  expect(text).not.toContain("internal");
  expect(text).not.toContain("ann");
  expect(text).toContain("~\\code");
  expect(hidden).toBe(1);
});
