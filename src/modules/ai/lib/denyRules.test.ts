import { describe, expect, it, vi } from "vitest";

vi.mock("../store/planStore", () => ({ usePlanStore: { getState: () => ({ active: false }) } }));

import { claudeName, commandsIn, hiddenFile, neverRule, ruleHits } from "./denyRules";

const ctx = { home: "/home/me", resolve: (p: string) => (/^([a-z]:)?\//i.test(p) ? p : `/w/${p}`) };
const hits = (text: string, tool: string, input: Record<string, unknown>) => ruleHits({ text, base: "/w" }, tool, input, ctx);
const bash = (rule: string, command: string) => hits(rule, "bash_run", { command });

describe("commands", () => {
  it("matches a command with anything after it, but not one that only starts the same", () => {
    expect(bash("Bash(git push:*)", "git push origin main")).toBe(true);
    expect(bash("Bash(git push:*)", "git push")).toBe(true);
    expect(bash("Bash(git push:*)", "git pushy")).toBe(false);
    expect(bash("Bash(npm run test)", "npm run test:unit")).toBe(false);
    expect(bash("Bash(rm -rf *)", "rm -rf build")).toBe(true);
  });
  it("finds it wherever it stands in the line", () => {
    for (const c of ["cd x && git push", "echo a; git  push -f", "FOO=1 sudo git push", "echo $(git push)", "true || git push", "echo a\ngit push"]) expect(bash("Bash(git push:*)", c), c).toBe(true);
    expect(bash("Bash(git push:*)", 'echo "about git push"')).toBe(false);
    expect(commandsIn("a | b && c")).toEqual(["a", "b", "c"]);
  });
  it("holds for terminals too", () => {
    expect(hits("Bash(npm publish:*)", "terminal_send", { text: "npm publish" })).toBe(true);
    expect(hits("Bash", "bash_background", { command: "x" })).toBe(true);
  });
});

describe("files", () => {
  it("keeps a file from being read by any way", () => {
    expect(hits("Read(./.env)", "read_file", { path: ".env" })).toBe(true);
    expect(hits("Read(./.env)", "read_file", { path: "/w/a/../.ENV" })).toBe(true);
    expect(hits("Read(./.env)", "read_file", { path: "a/.env" })).toBe(false);
    expect(hits("Read(.env)", "read_file", { path: "a/.env" })).toBe(true);
    expect(bash("Read(./.env)", "cat ./.env | head")).toBe(true);
    expect(bash("Read(./.env)", "cat .env.example")).toBe(false);
    expect(hits("Read(.env)", "copy_path", { from: ".env", to: "b" })).toBe(true);
    expect(hits("Read(.env)", "edit", { path: ".env" })).toBe(false);
  });
  it("covers folders, home and absolute paths", () => {
    expect(hits("Edit(src/gen/**)", "write_file", { path: "src/gen/a/b.ts" })).toBe(true);
    expect(hits("Edit(src/gen)", "delete_path", { path: "src/gen/a.ts" })).toBe(true);
    expect(hits("Edit(src/gen/**)", "edit", { path: "src/general.ts" })).toBe(false);
    expect(hits("Edit(src/*.ts)", "move_path", { from: "x.ts", to: "src/y.ts" })).toBe(true);
    expect(hits("Read(~/.ssh/**)", "read_file", { path: "/home/me/.ssh/id" })).toBe(true);
    expect(hits("Read(//etc/**)", "read_file", { path: "/etc/passwd" })).toBe(true);
    expect(ruleHits({ text: "Edit(gen/**)", base: "C:/W" }, "edit", { path: "c:\\w\\gen\\a" }, { home: "", resolve: (p) => p })).toBe(true);
  });
  it("leaves hidden files out of search results", () => {
    const rules = [{ text: "Read(*.pem)", base: "/w" }];
    expect(hiddenFile(rules, "/w/keys/a.pem", "/h")).toBe(true);
    expect(hiddenFile(rules, "/w/a.ts", "/h")).toBe(false);
  });
});

it("matches sites, servers and helpers", () => {
  expect(hits("WebFetch(domain:evil.com)", "web_fetch", { url: "https://a.evil.com/x" })).toBe(true);
  expect(hits("WebFetch(domain:evil.com)", "web_fetch", { url: "https://notevil.com" })).toBe(false);
  expect(hits("mcp__git", "mcp__git__push", {})).toBe(true);
  expect(hits("mcp__git__*", "mcp__git__push", {})).toBe(true);
  expect(hits("mcp__git__push", "mcp__git__pushy", {})).toBe(false);
  expect(hits("Agent(worker)", "run_subagent", { type: "worker" })).toBe(true);
  expect(hits("WebSearch", "web_search", {})).toBe(true);
  expect(hits("not a rule (", "bash_run", { command: "x" })).toBe(false);
});

it("suggests a rule that then holds for that very call", () => {
  const cases: [string, Record<string, unknown>, string | null][] = [
    ["bash_run", { command: "git push -f" }, "Bash(git push:*)"],
    ["bash_run", { command: "rm -rf x" }, "Bash(rm:*)"],
    ["bash_run", { command: "a && b" }, null],
    ["edit", { path: "/w/src/a.ts" }, "Edit(/src/a.ts)"],
    ["edit", { path: "src/a.ts" }, "Edit(/src/a.ts)"],
    ["edit", { path: "/other/a.ts" }, "Edit(//other/a.ts)"],
    ["edit", { path: "D:/x/a.ts" }, "Edit(D:/x/a.ts)"],
    ["web_fetch", { url: "https://x.com/a" }, "WebFetch(domain:x.com)"],
    ["mcp__s__t", {}, "mcp__s__t"],
  ];
  for (const [tool, input, rule] of cases) {
    expect(neverRule(tool, input, "/w")).toBe(rule);
    if (rule) expect(hits(rule, tool, input), rule).toBe(true);
  }
  expect(claudeName("multi_edit")).toBe("Edit");
});
