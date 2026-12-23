import { expect, it, vi } from "vitest";
vi.mock("./native", () => ({ native: {} }));
vi.mock("@/modules/git-actions/gitCli", () => ({}));
vi.mock("../acp/store", () => ({}));
vi.mock("../acp/EngineSwitcher", () => ({}));
vi.mock("../store/chatStore", () => ({}));
vi.mock("./attachSources", () => ({}));
vi.mock("./sessions", () => ({}));
import { blockAt } from "./findMentions";

it("takes a declaration to its end", () => {
  const ts = "const a = 1;\nexport function f(\n  x: number,\n): string {\n  if (x) {\n    y();\n  }\n\n  return z;\n}\n\nfunction g() {}";
  expect(blockAt(ts, 1).text).toBe(ts.split("\n").slice(1, 10).join("\n"));
  expect(blockAt(ts, 0).text).toBe("const a = 1;");
  const py = "class A:\n    def f(self):\n        return 1\n\n    def g(self):\n        pass\n\nx = 1";
  expect(blockAt(py, 0).text).toBe(py.split("\n").slice(0, 6).join("\n"));
  expect(blockAt(py, 1).text).toBe("    def f(self):\n        return 1");
  expect(blockAt("void f()\n{\n  a();\n}\nint b;", 0).text).toBe("void f()\n{\n  a();\n}");
});
