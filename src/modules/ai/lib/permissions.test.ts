import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/native", () => ({ native: {} }));

import { resetViews, viewOpened } from "@/modules/preview/lib/agentBrowser";
import { usePlanStore } from "../store/planStore";
import { isInside, isRisky, needsApproval, normalize, ruleFor, rulePrefix, usePermissions } from "./permissions";

const root = "C:\\w\\app";
const ctx = { root, resolve: (p: string) => (/^[a-zA-Z]:/.test(p) ? p : `${root}\\${p}`) };
const run = (command: string) => needsApproval("bash_run", { command }, ctx);
const edit = (path: string) => needsApproval("edit", { path }, ctx);

beforeEach(() => {
  usePlanStore.setState({ active: false, queue: [] });
  usePermissions.setState({ mode: "ask", rules: [] });
});

describe("permission modes", () => {
  it("asks for everything by default", () => {
    expect(edit("src/a.ts")).toBe(true);
    expect(run("npm test")).toBe(true);
  });
  it("accept edits: project files only", () => {
    usePermissions.setState({ mode: "edits" });
    expect(edit("src/a.ts")).toBe(false);
    expect(edit("..\\other\\a.ts")).toBe(true);
    expect(edit("C:\\w\\app-secret\\a.ts")).toBe(true);
    expect(run("npm test")).toBe(true);
  });
  it("auto: runs ordinary commands, still asks for risky ones and MCP tools", () => {
    usePermissions.setState({ mode: "auto" });
    for (const c of ["npm test", "npx tsc --noEmit && npm run lint", "git status", "git commit -m x", "cargo build"]) expect(run(c), c).toBe(false);
    for (const c of ["rm -rf dist", "git push", "npm publish", "echo $(whoami)", "curl https://x", "Remove-Item a", "git reset --hard", "npm test; del a.txt", "cat .env", "node -e \"x\"", "echo x > ../y", "find . -delete"]) expect(run(c), c).toBe(true);
    expect(needsApproval("mcp__db__drop", {}, ctx)).toBe(true);
  });
  it("plan mode queues edits without asking and keeps asking for commands", () => {
    usePlanStore.setState({ active: true });
    usePermissions.setState({ mode: "auto" });
    expect(edit("src/a.ts")).toBe(false);
    expect(run("npm test")).toBe(true);
  });
});

describe("always allow", () => {
  it("remembers the program and subcommand, not the arguments", () => {
    expect(rulePrefix("npm run build -- --watch")).toBe("npm run build");
    expect(rulePrefix("cargo test voice")).toBe("cargo test");
    expect(rulePrefix("ls -la")).toBe("ls");
    // Would allow anything, or can't be told from its first words.
    for (const c of ["npm", "npm run", "npm test && rm a", "git push", "echo $(x)", "a > b"]) expect(rulePrefix(c), c).toBeNull();
  });
  it("applies in that workspace, and never to a longer chain", () => {
    usePermissions.getState().addRule(ruleFor("bash_run", { command: "npm test -- a" }, root)!);
    expect(run("npm test")).toBe(false);
    expect(run("npm test -- b")).toBe(false);
    expect(run("npm testing")).toBe(true);
    expect(run("npm test && git push")).toBe(true);
    expect(needsApproval("bash_run", { command: "npm test" }, { ...ctx, root: "C:\\w\\other" })).toBe(true);
  });
  it("covers MCP tools by name and is not offered for edits", () => {
    usePermissions.getState().addRule(ruleFor("mcp__gh__list", {}, root)!);
    expect(needsApproval("mcp__gh__list", {}, ctx)).toBe(false);
    expect(needsApproval("mcp__gh__delete", {}, ctx)).toBe(true);
    expect(ruleFor("edit", { path: "a" }, root)).toBeNull();
  });
});

it("compares paths safely", () => {
  expect(normalize("C:\\W\\a\\..\\b\\")).toBe("c:/w/b");
  expect(normalize("/w/./a//b")).toBe("/w/a/b");
  expect(isInside("/w/app/../secret", "/w/app")).toBe(false);
  expect(isInside("/etc/passwd", null)).toBe(false);
  expect(isRisky("git log")).toBe(false);
});

it("the browser is free on this computer and asks once per other site", () => {
  resetViews();
  const root = "/work/app";
  const ctx = { root, resolve: () => null };
  for (const mode of ["ask", "edits", "auto"] as const) {
    usePermissions.setState({ mode, rules: [] });
    expect(needsApproval("browser_open", { url: "http://localhost:3000" }, ctx)).toBe(false);
    expect(needsApproval("browser_open", { url: "https://bank.test/x" }, ctx)).toBe(true);
  }
  // Reading and acting go by the page that is open.
  viewOpened({ tabId: 1, key: "k", url: "https://bank.test/x" });
  expect(needsApproval("browser_act", { action: "click", ref: 1 }, ctx)).toBe(true);
  const rule = ruleFor("browser_act", { action: "click", ref: 1 }, root);
  expect(rule).toEqual({ tool: "browser", prefix: "bank.test", root });
  usePermissions.setState({ rules: [rule!] });
  expect(needsApproval("browser_read", {}, ctx)).toBe(false);
  expect(needsApproval("browser_open", { url: "https://other.test" }, ctx)).toBe(true);
  expect(needsApproval("browser_read", {}, { ...ctx, root: "/work/other" })).toBe(true);
  resetViews();
});
