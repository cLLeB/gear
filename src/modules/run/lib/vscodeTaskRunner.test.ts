import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/appBridge", () => ({ app: () => ({}) }));
vi.mock("@/modules/ai/lib/native", () => ({ native: {} }));
vi.mock("@/modules/settings/preferences", () => ({ usePreferencesStore: { getState: () => ({ terminalShell: "" }) } }));

const { chainCommand, chainOf, ReadyWatch } = await import("./vscodeTaskRunner");
const { parseTasksJson, runTree } = await import("./vscodeTasks");

const tasks = parseTasksJson(
  `{ "tasks": [
    { "label": "deps", "type": "shell", "command": "npm ci" },
    { "label": "gen", "type": "shell", "command": "make gen", "options": { "cwd": "\${workspaceFolder}/proto", "env": { "V": "1" } } },
    { "label": "build", "type": "shell", "command": "npm run build", "dependsOn": ["deps", "gen"], "dependsOrder": "sequence" },
    { "label": "again", "dependsOn": ["deps", "build"] }
  ] }`,
  { workspaceFolder: "C:/w/app" },
  "windows",
);

describe("a task with what it depends on, in one terminal", () => {
  it("runs each once, in order, each in its folder, stopping at the first failure", () => {
    const chain = chainOf(runTree("again", tasks));
    expect(chain.map((t) => t.label)).toEqual(["deps", "gen", "build"]);
    expect(chainCommand(chain, "C:/w/app", "powershell")).toBe(
      "npm ci; if ($?) { Set-Location -LiteralPath 'C:/w/app/proto'; if ($?) { $env:V='1'; make gen; if ($?) { Set-Location -LiteralPath 'C:/w/app'; if ($?) { npm run build } } } }",
    );
    expect(chainCommand(chain, "C:/w/app", "posix")).toBe("npm ci && cd 'C:/w/app/proto' && env V='1' make gen && cd 'C:/w/app' && npm run build");
  });
});

describe("a background task's ready line", () => {
  const cmd = "python -u -c 'print(''booting''); time.sleep(3); print(''ready now'')'";
  it("isn't the command the shell echoes, even wrapped over lines", () => {
    const w = new ReadyWatch(cmd, /ready now/);
    expect(w.push(["PS C:\w> python -u -c 'print(''booting''); time.sl", "eep(3); print(''ready now'')'"])).toBe(false);
    expect(w.push(["booting"])).toBe(false);
    expect(w.push(["ready now"])).toBe(true);
  });
  it("counts every line once the echo is given up on", () => {
    const w = new ReadyWatch(cmd, /ready now/);
    expect(w.push(["ready now"])).toBe(false);
    w.pastEcho();
    expect(w.push(["ready now"])).toBe(true);
  });
});
