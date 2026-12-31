import { describe, expect, it } from "vitest";
import { adapterFor, cargoBinaryName, defaultConfigFor, envNames, fileUrl, parseLaunchJson, resolveConfig, substitute, withEnvFile } from "./launchConfig";

const ctx = { workspaceFolder: "/w/proj", file: "/w/proj/src/app/main.py", env: { HOME: "/home/me" } };

describe("variables", () => {
  it("substitutes VS Code variables deeply", () => {
    expect(
      substitute({ a: "${workspaceFolder}/x", b: ["${fileBasenameNoExtension}", "${relativeFile}", "${fileDirname}"], c: { d: "${env:HOME}/${fileExtname}" }, e: "${unknown}" }, ctx),
    ).toEqual({ a: "/w/proj/x", b: ["main", "src/app/main.py", "/w/proj/src/app"], c: { d: "/home/me/.py" }, e: "${unknown}" });
  });
});

describe("launch.json", () => {
  it("parses JSONC", () => {
    const text = `{
      // comment with "quotes"
      "version": "0.2.0",
      "configurations": [
        { "name": "A", "type": "python", "request": "launch", "program": "http://x/*not a comment*/", }, /* block */
        { "name": "bad" },
      ],
    }`;
    const cfgs = parseLaunchJson(text);
    expect(cfgs.map((c) => c.name)).toEqual(["A"]);
    expect(cfgs[0].program).toBe("http://x/*not a comment*/");
  });

  it("maps types to adapters", () => {
    expect(adapterFor("debugpy")).toBe("python");
    expect(adapterFor("pwa-node")).toBe("node");
    expect(adapterFor("lldb", (k) => k === "lldb")).toBe("lldb");
    expect(adapterFor("cppdbg", (k) => k === "gdb")).toBe("gdb");
    expect(adapterFor("coreclr")).toBeNull();
  });

  it("resolves configurations", () => {
    const py = resolveConfig({ name: "Py", type: "python", request: "launch", module: "pkg.cli", args: ["--v"], preLaunchTask: "build" }, ctx);
    // The tasks.json task to run first is kept, not passed to the adapter.
    expect(py).toEqual({ name: "Py", adapter: "python", request: "launch", args: { module: "pkg.cli", args: ["--v"], console: "internalConsole" }, cwd: "/w/proj", preLaunch: undefined, preLaunchTask: "build", envFile: { path: "/w/proj/.env", optional: true } });
    expect(resolveConfig({ name: "P", type: "python", request: "launch", postDebugTask: "clean" }, ctx)).toMatchObject({ postDebugTask: "clean" });
    const cpp = resolveConfig(
      { name: "C", type: "cppdbg", request: "launch", program: "${workspaceFolder}/build/app", environment: [{ name: "X", value: "1" }], MIMode: "gdb", cwd: "${workspaceFolder}/build" },
      ctx,
      (k) => k === "gdb",
    );
    expect(cpp).toMatchObject({ adapter: "gdb", cwd: "/w/proj/build", args: { program: "/w/proj/build/app", env: { X: "1" } } });
    expect(cpp.args.MIMode).toBeUndefined();
    const node = resolveConfig({ name: "N", type: "node", request: "launch", program: "${file}", preLaunchCommand: "npm run build" }, { ...ctx, file: "/w/proj/a.js" });
    expect(node).toMatchObject({ adapter: "node", args: { type: "pwa-node", program: "/w/proj/a.js", console: "internalConsole" }, preLaunch: "npm run build" });
    // Source maps of the project only, as VS Code has it, unless the configuration says otherwise.
    expect(node.args.resolveSourceMapLocations).toEqual(["/w/proj/**", "!**/node_modules/**"]);
    expect(resolveConfig({ name: "N", type: "node", request: "launch", resolveSourceMapLocations: null }, ctx).args.resolveSourceMapLocations).toBeNull();
    expect(() => resolveConfig({ name: "X", type: "coreclr", request: "launch" }, ctx)).toThrow(/Unsupported/);
  });
});

describe("defaults", () => {
  it("builds a config per file type", () => {
    expect(defaultConfigFor("/a/b.py")?.type).toBe("python");
    expect(defaultConfigFor("/a/b.ts")?.runtimeArgs).toEqual(["--yes", "tsx"]);
    expect(defaultConfigFor("/a/main.go")?.program).toBe("${fileDirname}");
    expect(defaultConfigFor("/a/main.rs")).toBeNull();
    expect(defaultConfigFor("/a/main.rs", { cargoBinary: "/w/target/debug/app" })?.program).toBe("/w/target/debug/app");
    expect(defaultConfigFor("/a/readme.md")).toBeNull();
  });

  it("reads cargo binary names", () => {
    expect(cargoBinaryName('[package]\nname = "gear"\nversion = "0.1.0"\n')).toBe("gear");
    expect(cargoBinaryName('[package]\nname = "lib"\n\n[[bin]]\nname = "tool"\npath = "src/main.rs"\n')).toBe("tool");
  });

  it("takes the environment from an env file the adapter wouldn't read", () => {
    const named = resolveConfig({ name: "G", type: "go", request: "launch", program: ".", envFile: "${workspaceFolder}/dev.env", env: { PORT: "9" } }, ctx);
    expect(named.envFile).toEqual({ path: "/w/proj/dev.env", optional: false });
    expect(named.args.envFile).toBeUndefined();
    // What the configuration sets itself wins over the file.
    expect(withEnvFile(named, { PORT: "1", DB: "x" }).args.env).toEqual({ PORT: "9", DB: "x" });
    // Python reads the project's .env when none is named, as VS Code does.
    expect(resolveConfig({ name: "P", type: "python", request: "launch" }, ctx).envFile).toEqual({ path: "/w/proj/.env", optional: true });
    // js-debug reads envFile itself.
    const node = resolveConfig({ name: "N", type: "node", request: "launch", envFile: "/w/proj/.env" }, ctx);
    expect([node.envFile, node.args.envFile]).toEqual([undefined, "/w/proj/.env"]);
  });

  it("finds the variables a configuration reads", () => {
    expect(envNames({ program: "${env:HOME}/a", args: ["${env:TOKEN}", "${file}"], env: { X: "${env:HOME}" } })).toEqual(["HOME", "TOKEN"]);
  });

  it("debugs TypeScript the quickest way it can", () => {
    const loader = fileUrl("C:/Users/me/AppData/Local/npm-cache/_npx/ab/node_modules/tsx/dist/loader.mjs");
    expect(loader).toBe("file:///C:/Users/me/AppData/Local/npm-cache/_npx/ab/node_modules/tsx/dist/loader.mjs");
    expect(fileUrl("/home/me/my app/#1/x.mjs")).toBe("file:///home/me/my%20app/%231/x.mjs");
    expect(defaultConfigFor("/a/main.ts", { ts: { tsxLoader: loader } })).toMatchObject({ runtimeArgs: ["--import", loader] });
    expect(defaultConfigFor("/a/main.ts", { ts: { tsxLoader: loader } })?.runtimeExecutable).toBeUndefined();
    expect(defaultConfigFor("/a/main.cts", { ts: { nodeStripsTypes: true } })).toMatchObject({ type: "node", program: "${file}" });
    expect(defaultConfigFor("/a/main.ts", { ts: { nodeStripsTypes: true } })?.runtimeArgs).toBeUndefined();
    // Nothing on disk: npx fetches tsx (slow, but it works).
    expect(defaultConfigFor("/a/main.ts")).toMatchObject({ runtimeExecutable: "npx", runtimeArgs: ["--yes", "tsx"] });
  });
});
