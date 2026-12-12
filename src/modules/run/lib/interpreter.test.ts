import { describe, expect, it } from "vitest";
import { findVenvPython, type InterpreterProbe, isStoreStub, projectManagerPython, pythonInterpreter, relativePath, searchDirs } from "./interpreter";

type Tree = Record<string, { name: string; isDir: boolean }[]>;

const probeFor = (tree: Tree, onPath: Record<string, string> = {}): InterpreterProbe => ({
  list: async (dir) => tree[dir] ?? null,
  which: async (p) => onPath[p] ?? null,
});

const dir = (name: string) => ({ name, isDir: true });
const file = (name: string) => ({ name, isDir: false });

describe("searchDirs", () => {
  it("walks from the file's folder up to the workspace root", () => {
    expect(searchDirs("C:\\w\\src\\pkg", "C:/w")).toEqual(["C:/w/src/pkg", "C:/w/src", "C:/w"]);
  });
  it("looks only beside the file when it sits outside the workspace", () => {
    expect(searchDirs("/tmp/x", "/home/me/w")).toEqual(["/tmp/x"]);
    expect(searchDirs("/tmp/x", null)).toEqual(["/tmp/x"]);
  });
  it("does not take a sibling with a common prefix for the root", () => {
    expect(searchDirs("/w2/a", "/w")).toEqual(["/w2/a"]);
  });
});

describe("findVenvPython", () => {
  const winVenv: Tree = {
    "C:/w/src": [file("main.py")],
    "C:/w": [dir("src"), dir(".venv")],
    "C:/w/.venv": [file("pyvenv.cfg"), dir("Scripts")],
    "C:/w/.venv/Scripts": [file("python.exe"), file("pip.exe")],
  };

  it("finds the project's virtualenv above the file", async () => {
    expect(await findVenvPython("C:/w/src", "C:/w", probeFor(winVenv), true)).toBe("C:/w/.venv/Scripts/python.exe");
  });

  it("uses bin/python on macOS and Linux", async () => {
    const tree: Tree = {
      "/w": [dir("venv")],
      "/w/venv": [file("pyvenv.cfg"), dir("bin")],
      "/w/venv/bin": [file("python"), file("python3")],
    };
    expect(await findVenvPython("/w", "/w", probeFor(tree), false)).toBe("/w/venv/bin/python");
  });

  it("ignores a folder named env that is not a virtualenv, and a .env file", async () => {
    const tree: Tree = {
      "/w": [dir("env"), file(".env")],
      "/w/env": [file("settings.yaml")],
    };
    expect(await findVenvPython("/w", "/w", probeFor(tree), false)).toBeNull();
  });

  it("prefers the virtualenv nearest the file", async () => {
    const tree: Tree = {
      "/w/svc": [dir(".venv")],
      "/w/svc/.venv": [file("pyvenv.cfg")],
      "/w/svc/.venv/bin": [file("python")],
      "/w": [dir(".venv")],
      "/w/.venv": [file("pyvenv.cfg")],
      "/w/.venv/bin": [file("python")],
    };
    expect(await findVenvPython("/w/svc", "/w", probeFor(tree), false)).toBe("/w/svc/.venv/bin/python");
  });
});

describe("pythonInterpreter", () => {
  const stub = "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe";

  it("recognises the Microsoft Store alias", () => {
    expect(isStoreStub(stub)).toBe(true);
    expect(isStoreStub("C:\\Python312\\python.exe")).toBe(false);
  });

  it("keeps plain python when a real one is on PATH", async () => {
    expect(await pythonInterpreter("C:/w", "C:/w", probeFor({}, { python: "C:\\Python312\\python.exe" }), true)).toBe("python");
  });

  it("uses the py launcher instead of the Store alias on Windows", async () => {
    expect(await pythonInterpreter("C:/w", "C:/w", probeFor({}, { python: stub, py: "C:\\Windows\\py.exe" }), true)).toBe("py");
  });

  it("falls back to python3 where there is no python", async () => {
    expect(await pythonInterpreter("/w", "/w", probeFor({}, { python3: "/usr/bin/python3" }), false)).toBe("python3");
  });

  it("leaves python as is when nothing is found, so the shell's own error shows", async () => {
    expect(await pythonInterpreter("/w", "/w", probeFor({}), false)).toBe("python");
  });
});

describe("relativePath", () => {
  it("climbs out of the run folder to the project's virtualenv", () => {
    expect(relativePath("C:/w/src", "C:/w/.venv/Scripts/python.exe", true)).toBe("..\\.venv\\Scripts\\python.exe");
    expect(relativePath("/w/src", "/w/.venv/bin/python", false)).toBe("../.venv/bin/python");
  });
  it("marks a program below the folder as a path, not a PATH lookup", () => {
    expect(relativePath("/w", "/w/.venv/bin/python", false)).toBe("./.venv/bin/python");
    expect(relativePath("c:/W", "C:/w/venv/Scripts/python.exe", true)).toBe(".\\venv\\Scripts\\python.exe");
  });
  it("stays absolute across drives or from the root", () => {
    expect(relativePath("D:/w", "C:/w/.venv/Scripts/python.exe", true)).toBeNull();
    expect(relativePath("/home/me", "/opt/venv/bin/python", false)).toBeNull();
  });
});

describe("projectManagerPython", () => {
  const tree: Tree = {
    "/w/app/src": [file("main.py")],
    "/w/app": [file("pyproject.toml"), file("uv.lock"), dir("src")],
    "/w": [file("poetry.lock")],
  };

  it("runs through uv when the project locks with uv and uv is installed", async () => {
    expect(await projectManagerPython("/w/app/src", "/w", probeFor(tree, { uv: "/bin/uv" }))).toEqual({ prefix: "uv run python", root: "/w/app" });
  });

  it("falls back when the tool is missing, without climbing past the project", async () => {
    expect(await projectManagerPython("/w/app/src", "/w", probeFor(tree, { poetry: "/bin/poetry" }))).toBeNull();
  });

  it("finds poetry, pdm and pipenv projects", async () => {
    const t: Tree = { "/p": [file("Pipfile.lock")] };
    expect((await projectManagerPython("/p", "/p", probeFor(t, { pipenv: "x" })))?.prefix).toBe("pipenv run python");
  });
});
