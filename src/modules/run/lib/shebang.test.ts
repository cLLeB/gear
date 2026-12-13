import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/platform", () => ({ IS_WINDOWS: false }));

import { resolveRunSpec } from "./resolve";
import { parseShebang, shebangConfig } from "./shebang";

describe("parseShebang", () => {
  it("reads direct interpreters and env forms", () => {
    expect(parseShebang("#!/bin/bash")).toEqual({ interpreter: "/bin/bash", args: [] });
    expect(parseShebang("#!/usr/bin/env node")).toEqual({ interpreter: "node", args: [] });
    expect(parseShebang("#!/usr/bin/env -S deno run --allow-read")).toEqual({ interpreter: "deno", args: ["run", "--allow-read"] });
    expect(parseShebang("#! /usr/bin/env FOO=1 ruby -w")).toEqual({ interpreter: "ruby", args: ["-w"] });
  });

  it("ignores a byte order mark and rejects non-shebangs", () => {
    expect(parseShebang(`${String.fromCharCode(0xfeff)}#!/bin/sh`)?.interpreter).toBe("/bin/sh");
    expect(parseShebang("# comment")).toBeNull();
    expect(parseShebang("#!/usr/bin/env")).toBeNull();
  });
});

describe("shebangConfig", () => {
  it("keeps absolute interpreters on POSIX and uses names on Windows", () => {
    expect(shebangConfig("#!/bin/bash -e", false)?.command).toBe("/bin/bash -e {file}");
    expect(shebangConfig("#!/bin/bash -e", true)?.command).toBe("bash -e {file}");
    expect(shebangConfig("#!/usr/bin/env node", false)).toMatchObject({ id: "shebang", name: "node (shebang)", command: "node {file}" });
  });

  it("sends any Python through the Python preset", () => {
    expect(shebangConfig("#!/usr/bin/env python3", true)).toEqual({ id: "python", name: "Python", command: "python {file}" });
    expect(shebangConfig("#!/usr/bin/python3.12 -u", false)?.command).toBe("python -u {file}");
  });
});

describe("resolveRunSpec with a first line", () => {
  it("runs an extensionless script by its shebang", () => {
    const spec = resolveRunSpec("/w/bin/deploy", { firstLine: "#!/usr/bin/env bash" });
    expect(spec).toMatchObject({ label: "bash (shebang)", command: "bash /w/bin/deploy", cwd: "/w/bin" });
  });

  it("prefers a config that claims the extension", () => {
    expect(resolveRunSpec("/w/a.py", { firstLine: "#!/usr/bin/env bash" })?.label).toBe("Python");
  });

  it("returns nothing without a shebang", () => {
    expect(resolveRunSpec("/w/README", { firstLine: "hello" })).toBeNull();
  });
});
