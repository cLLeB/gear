import { describe, expect, it } from "vitest";
import { ancestors, rustRun } from "./rust";

const q = (s: string) => (/\s/.test(s) ? `'${s}'` : s);

describe("ancestors", () => {
  it("walks up to the stop folder", () => {
    expect(ancestors("C:\\w\\crate\\src\\bin", "C:/w")).toEqual(["C:/w/crate/src/bin", "C:/w/crate/src", "C:/w/crate", "C:/w"]);
    expect(ancestors("/a/b", null)).toEqual(["/a/b", "/a"]);
  });
});

describe("rustRun", () => {
  it("compiles a lone file with rustc and runs it on success", () => {
    expect(rustRun("/w/scratch/hello.rs", null, q, false)).toEqual({ command: "rustc hello.rs -o ./hello && ./hello", cwd: "/w/scratch" });
    expect(rustRun("C:/w/my prog.rs", null, q, true).command).toBe("rustc 'my prog.rs' -o '.\\my prog.exe' && '.\\my prog.exe'");
  });

  it("runs a crate's main from the crate, not the workspace", () => {
    expect(rustRun("/w/tools/cli/src/main.rs", "/w/tools/cli", q, false)).toEqual({ command: "cargo run", cwd: "/w/tools/cli" });
  });

  it("picks --bin and --example from the layout", () => {
    expect(rustRun("/c/src/bin/migrate.rs", "/c", q, false).command).toBe("cargo run --bin migrate");
    expect(rustRun("/c/src/bin/seed/main.rs", "/c", q, false).command).toBe("cargo run --bin seed");
    expect(rustRun("/c/examples/demo.rs", "/c", q, false).command).toBe("cargo run --example demo");
    expect(rustRun("/c/src/lib.rs", "/c", q, false).command).toBe("cargo run");
  });
});
