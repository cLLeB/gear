import { expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.mock("../lib/useTerminalSession", () => ({ isLeafCommandRunning: () => false, writeToSession: vi.fn() }));
const { nextPrompt, usableNext } = await import("./nextCommand");

it("offers one harmless command that isn't the last one again", () => {
  expect(usableNext("`npm test`", "npm i")).toBe("npm test");
  for (const none of ["-", "", "npm i", "rm -rf /", "# cannot: no"]) expect(usableNext(none, "npm i"), none).toBe("");
});

it("tells how the commands ended, without secrets", () => {
  const key = `ghp_${"a1B2".repeat(9)}`;
  const p = nextPrompt([{ command: "npm i", exitCode: 0 }, { command: `curl -H ${key}`, exitCode: 1 }], { output: "x".repeat(5000), cwd: "/w" }, "Linux");
  expect(p).toContain("(exit 1)");
  expect(p).toContain("Folder: /w");
  expect(p).not.toContain(key);
  expect(p.length).toBeLessThan(2_000);
});
