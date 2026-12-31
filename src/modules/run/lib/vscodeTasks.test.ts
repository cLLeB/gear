import { describe, expect, it } from "vitest";
import { parseTasksJson, runSteps, runTree, type VsTask, withEnv } from "./vscodeTasks";

const ctx = { workspaceFolder: "C:/w/app", file: "C:/w/app/src/main.cpp", pathSep: "\\", env: { HOME: "C:/Users/me" } };

const TASKS = `{
  // VS Code writes comments and trailing commas here
  "version": "2.0.0",
  "options": { "env": { "MODE": "dev" } },
  "tasks": [
    {
      "label": "build",
      "type": "shell",
      "command": "g++",
      "args": ["-g", "\${file}", "-o", "\${fileDirname}\\\\out.exe", "&&", "echo", "built ok"],
      "group": { "kind": "build", "isDefault": true },
      "problemMatcher": ["$gcc"],
    },
    { "label": "compile", "type": "cppbuild", "command": "C:\\\\Program Files\\\\LLVM\\\\bin\\\\clang++.exe", "args": ["-g", "\${relativeFile}"], "options": { "cwd": "\${workspaceFolder}/src" } },
    { "type": "npm", "script": "lint", "path": "web/" },
    { "type": "typescript", "tsconfig": "tsconfig.json", "option": "watch", "problemMatcher": ["$tsc-watch"] },
    { "label": "serve", "command": "node", "args": ["server.js"], "isBackground": true, "problemMatcher": { "background": { "beginsPattern": "start", "endsPattern": "listening on \\\\d+" } } },
    { "label": "all", "dependsOn": ["build", "npm: lint"], "dependsOrder": "sequence" },
    { "label": "os", "command": "make", "windows": { "command": "nmake", "options": { "env": { "CC": "cl" } } } },
    { "label": "gulp", "type": "gulp", "task": "default" },
  ],
}`;

describe("tasks.json", () => {
  const tasks = parseTasksJson(TASKS, ctx, "windows");
  const by = (l: string) => tasks.find((t) => t.label === l) as VsTask;

  it("reads every kind Gear can run, with variables filled in", () => {
    expect(tasks.map((t) => t.label)).toEqual(["build", "compile", "npm: lint", "tsc: watch - tsconfig.json", "serve", "all", "os", "gulp"]);
    // Shell text stays shell text: && keeps working, the arg with a space is quoted.
    expect(by("build").command).toBe("g++ -g C:/w/app/src/main.cpp -o C:/w/app/src\\out.exe && echo 'built ok'");
    expect(by("build")).toMatchObject({ group: "build", isDefault: true, cwd: "C:/w/app", env: { MODE: "dev" } });
    // A program with a space in its path is called, not run as text.
    expect(by("compile")).toMatchObject({ command: "& 'C:\\Program Files\\LLVM\\bin\\clang++.exe' -g src/main.cpp", cwd: "C:/w/app/src" });
    expect(by("npm: lint")).toMatchObject({ command: "npm run lint", cwd: "C:/w/app/web" });
    expect(by("tsc: watch - tsconfig.json")).toMatchObject({ command: "npx tsc -p tsconfig.json --watch", background: true });
    expect(by("serve")).toMatchObject({ command: "node server.js", background: true, readyPattern: "listening on \\d+" });
    expect(by("all")).toMatchObject({ command: "", dependsOn: ["build", "npm: lint"], sequence: true });
  });

  it("quotes what the shell would misread, and leaves its operators alone", () => {
    const t = parseTasksJson(
      `{ "tasks": [{ "label": "x", "type": "shell", "command": "python", "args": ["-c", "open('a.txt','w').write('done')", "|", "more", "*.py", ""] }] }`,
      ctx,
      "windows",
    );
    expect(t[0].command).toBe("python -c 'open(''a.txt'',''w'').write(''done'')' | more *.py ''");
    const p = parseTasksJson(`{ "tasks": [{ "label": "x", "type": "shell", "command": "ls", "args": ["src/*.c", "a,b", "$HOME"] }] }`, ctx, "linux");
    expect(p[0].command).toBe("ls src/*.c a,b '$HOME'");
  });

  it("takes the part for this computer's system", () => {
    expect(by("os")).toMatchObject({ command: "nmake", env: { MODE: "dev", CC: "cl" } });
    expect(parseTasksJson(TASKS, ctx, "linux").find((t) => t.label === "os")).toMatchObject({ command: "make", env: { MODE: "dev" } });
  });

  it("says why an extension's task type can't run", () => {
    expect(by("gulp").unsupported).toMatch(/type "gulp"/);
    expect(() => runTree("gulp", tasks)).toThrow(/can't run in Gear/);
  });

  it("sets the environment for the shell", () => {
    expect(withEnv(by("os"), true)).toBe("$env:MODE='dev'; $env:CC='cl'; nmake");
    expect(withEnv({ command: "make", env: { A: "1 2" } }, false)).toBe("env A='1 2' make");
  });

  it("runs what a task depends on first, each once, in its order", async () => {
    const list = parseTasksJson(
      `{ "tasks": [
        { "label": "a", "command": "a" },
        { "label": "b", "command": "b", "dependsOn": "a" },
        { "label": "c", "command": "c", "dependsOn": ["a", "b"], "dependsOrder": "sequence" },
        { "label": "loop1", "dependsOn": "loop2" }, { "label": "loop2", "dependsOn": "loop1" }
      ] }`,
      ctx,
      "linux",
    );
    const ran: string[] = [];
    await runSteps(runTree("c", list), async (t) => void ran.push(t.label));
    expect(ran).toEqual(["a", "b", "c"]);
    expect(() => runTree("loop1", list)).toThrow("loop1 → loop2 → loop1");
    expect(() => runTree("nope", list)).toThrow('No task named "nope"');
    // A failure stops what comes after it.
    const after: string[] = [];
    await expect(runSteps(runTree("c", list), async (t) => { if (t.label === "b") throw new Error("b failed"); after.push(t.label); })).rejects.toThrow("b failed");
    expect(after).toEqual(["a"]);
  });

  it("throws on a file that isn't JSON", () => {
    expect(() => parseTasksJson("{ tasks: [", ctx, "linux")).toThrow();
  });
});
