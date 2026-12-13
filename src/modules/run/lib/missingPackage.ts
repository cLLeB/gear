/**
 * A run that died on a missing package, and the command that installs it
 * into the environment the run used: pip through the same interpreter (so a
 * virtualenv gets it), the project's manager for uv/Poetry/PDM/Pipenv, and
 * the project's package manager for Node.
 */

/** Import names whose PyPI package is named differently. */
const PYPI_NAMES: Record<string, string> = {
  cv2: "opencv-python",
  PIL: "pillow",
  sklearn: "scikit-learn",
  yaml: "pyyaml",
  bs4: "beautifulsoup4",
  dotenv: "python-dotenv",
  dateutil: "python-dateutil",
  Crypto: "pycryptodome",
  jwt: "pyjwt",
  serial: "pyserial",
  usb: "pyusb",
  win32api: "pywin32",
  win32con: "pywin32",
  attr: "attrs",
  google: "google-api-python-client",
  telegram: "python-telegram-bot",
  docx: "python-docx",
  pptx: "python-pptx",
  magic: "python-magic",
  skimage: "scikit-image",
  fitz: "pymupdf",
};

/** The top-level module Python couldn't import, or null. */
export function missingPythonModule(output: string): string | null {
  const m = /ModuleNotFoundError: No module named '([\w.]+)'/.exec(output);
  return m ? m[1].split(".")[0] : null;
}

/** The package Node couldn't resolve (bare specifiers only, not ./relative files). */
export function missingNodeModule(output: string): string | null {
  const m = /Cannot find (?:module|package) '([^']+)'/.exec(output) ?? /ERR_MODULE_NOT_FOUND[^\n]*'([^']+)'/.exec(output);
  if (!m) return null;
  const spec = m[1];
  if (/^(\.|\/|[A-Za-z]:[\\/]|node:)/.test(spec)) return null;
  // @scope/pkg/sub → @scope/pkg ; pkg/sub → pkg
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

export function pypiName(module: string): string {
  return PYPI_NAMES[module] ?? module;
}

export type InstallSuggestion = { package: string; command: string };

/**
 * `program` is how the run invoked Python ("..\.venv\Scripts\python.exe",
 * "uv run python", "python3"); the install goes to that same environment.
 */
export function pythonInstall(module: string, program: string): InstallSuggestion {
  const pkg = pypiName(module);
  const manager = /^(uv|poetry|pdm|pipenv) run python$/.exec(program.trim());
  if (manager) {
    const add = manager[1] === "pipenv" ? "pipenv install" : `${manager[1]} add`;
    return { package: pkg, command: `${add} ${pkg}` };
  }
  return { package: pkg, command: `${program} -m pip install ${pkg}` };
}

/** npm/pnpm/yarn/bun by the project's lock file. */
export function nodeInstall(pkg: string, lockFiles: string[]): InstallSuggestion {
  const has = (n: string) => lockFiles.includes(n);
  const manager = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lock") || has("bun.lockb") ? "bun" : "npm";
  // A project that declares its dependencies but was never installed needs
  // all of them, not just the first one that failed.
  if (has("package.json") && !has("node_modules")) return { package: "dependencies", command: `${manager} install` };
  return { package: pkg, command: manager === "npm" ? `npm install ${pkg}` : `${manager} add ${pkg}` };
}
