import { beforeEach, expect, it, vi } from "vitest";

vi.mock("./native", () => ({ native: {} }));
const os = vi.hoisted(() => ({ windows: false }));
vi.mock("@/lib/platform", async (orig) => ({ ...(await orig<object>()), get IS_WINDOWS() { return os.windows; } }));

import { needsApproval, ruleFor, usePermissions } from "./permissions";
import { sandboxFor, sandboxNote } from "./sandbox";

const ctx = { root: "/w/app", resolve: (p: string) => p };
const run = (command: string, more = {}) => needsApproval("bash_run", { command, ...more }, ctx);

beforeEach(() => {
  os.windows = false;
  usePermissions.setState({ mode: "edits", rules: [], sandbox: true, sandboxNetwork: false });
});

it("runs confined commands without asking when edits do", () => {
  expect(run("make && ./thing")).toBe(false);
  expect(run("git push")).toBe(true);
  usePermissions.setState({ mode: "ask" });
  expect(run("make")).toBe(true);
});

it("keeps asking where a command could still reach the network", () => {
  usePermissions.setState({ sandboxNetwork: true });
  expect(run("make")).toBe(true);
  usePermissions.setState({ sandboxNetwork: false });
  os.windows = true;
  expect(run("make")).toBe(true);
});

it("always asks before leaving the sandbox, and offers no rule for it", () => {
  usePermissions.setState({ mode: "auto", rules: [{ tool: "bash_run", prefix: "make", root: "/w/app" }] });
  expect(run("make")).toBe(false);
  expect(run("make", { outside_sandbox: true })).toBe(true);
  expect(ruleFor("bash_run", { command: "make", outside_sandbox: true }, "/w/app")).toBeNull();
  expect(needsApproval("terminal_open", { command: "make" }, ctx)).toBe(true);
});

it("confines to the project, and never runs unconfined for lack of one", () => {
  expect(sandboxFor("/w/app", null)).toMatchObject({ root: "/w/app", network: false });
  expect(sandboxFor("/w/app", null, true)).toBeNull();
  expect(() => sandboxFor(null, null)).toThrow(/project/);
  usePermissions.setState({ sandbox: false });
  expect(sandboxFor(null, null)).toBeNull();
});

it("explains failures that look like its doing", () => {
  expect(sandboxNote({ exit_code: 1, stdout: "", stderr: "touch: cannot touch 'x': Permission denied" })).toMatch(/outside_sandbox/);
  expect(sandboxNote({ exit_code: 1, stdout: "3 tests failed", stderr: "" })).toBeUndefined();
  expect(sandboxNote({ exit_code: 0, stdout: "", stderr: "permission denied" })).toBeUndefined();
});
