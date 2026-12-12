import { describe, expect, it } from "vitest";
import { missingNodeModule, missingPythonModule, nodeInstall, pythonInstall } from "./missingPackage";

describe("missing Python modules", () => {
  it("reads the module from the traceback", () => {
    expect(missingPythonModule("Traceback...\nModuleNotFoundError: No module named 'requests'\n")).toBe("requests");
    expect(missingPythonModule("ModuleNotFoundError: No module named 'google.cloud'")).toBe("google");
    expect(missingPythonModule("ImportError: cannot import name 'x'")).toBeNull();
  });

  it("installs into the interpreter the run used, under the PyPI name", () => {
    expect(pythonInstall("cv2", "..\\.venv\\Scripts\\python.exe")).toEqual({ package: "opencv-python", command: "..\\.venv\\Scripts\\python.exe -m pip install opencv-python" });
    expect(pythonInstall("requests", "py").command).toBe("py -m pip install requests");
  });

  it("uses the project manager when the run went through one", () => {
    expect(pythonInstall("yaml", "uv run python").command).toBe("uv add pyyaml");
    expect(pythonInstall("requests", "poetry run python").command).toBe("poetry add requests");
    expect(pythonInstall("requests", "pipenv run python").command).toBe("pipenv install requests");
  });
});

describe("missing Node packages", () => {
  it("reads CommonJS and ESM errors, scoped and deep imports", () => {
    expect(missingNodeModule("Error: Cannot find module 'express'\nRequire stack:")).toBe("express");
    expect(missingNodeModule("Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'chalk' imported from /w/a.mjs")).toBe("chalk");
    expect(missingNodeModule("Cannot find module '@scope/pkg/sub/path'")).toBe("@scope/pkg");
    expect(missingNodeModule("Cannot find module 'lodash/fp'")).toBe("lodash");
  });

  it("ignores missing local files", () => {
    expect(missingNodeModule("Cannot find module './util'")).toBeNull();
    expect(missingNodeModule("Cannot find module 'C:\\w\\x.js'")).toBeNull();
  });

  it("picks the package manager from the lock file", () => {
    expect(nodeInstall("express", ["pnpm-lock.yaml"]).command).toBe("pnpm add express");
    expect(nodeInstall("express", []).command).toBe("npm install express");
  });

  it("installs everything when the project was never installed", () => {
    expect(nodeInstall("express", ["package.json", "pnpm-lock.yaml"])).toEqual({ package: "dependencies", command: "pnpm install" });
    expect(nodeInstall("express", ["package.json", "node_modules"]).command).toBe("npm install express");
  });
});
