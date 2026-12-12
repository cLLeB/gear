import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/platform", () => ({ IS_WINDOWS: true }));

import { planRunSubmission, shellDialect } from "./plan";

describe("on Windows", () => {
  it("treats the default shell (none chosen) as PowerShell", () => {
    expect(shellDialect(null)).toBe("powershell");
    expect(shellDialect("C:\\Windows\\System32\\cmd.exe")).toBe("cmd");
  });

  it("turns a compile-then-run chain into PowerShell 5.1 syntax by default", () => {
    const spec = { configId: "rust", source: "preset" as const, label: "Rust", command: "rustc a.rs -o .\\a.exe && .\\a.exe", cwd: "C:/w", env: {} };
    expect(planRunSubmission(spec, "C:/w", shellDialect(null))).toEqual(["rustc a.rs -o .\\a.exe; if ($?) { .\\a.exe }"]);
  });
});
