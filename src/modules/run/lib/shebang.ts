/**
 * Scripts that say how they run: a `#!` first line. Used when no run config
 * claims the file's extension (an extensionless `deploy`, a `.cgi`, a tool
 * script), so the Run button works on them too.
 */

import type { RunConfig } from "./types";

export function parseShebang(firstLine: string): { interpreter: string; args: string[] } | null {
  const m = /^#!\s*(.+?)\s*$/.exec(firstLine.replace(/^\uFEFF/, ""));
  if (!m) return null;
  const tokens = m[1].split(/\s+/);
  let i = 0;
  const first = tokens[0];
  if (/(^|\/)env$/.test(first)) {
    i = 1;
    // `env -S python3 -u`, `env VAR=1 node`: skip env's own flags and assignments.
    while (i < tokens.length && (tokens[i].startsWith("-") || /^\w+=/.test(tokens[i]))) i++;
    if (i >= tokens.length) return null;
  }
  return { interpreter: tokens[i], args: tokens.slice(i + 1) };
}

const PYTHON = /^python(\d(\.\d+)?)?$/;

/**
 * A run config for a script's shebang. Python goes through the Python preset
 * (so its virtualenv and Windows launcher rules apply); elsewhere Windows uses
 * the interpreter's name on PATH, since `/usr/bin/…` doesn't exist there.
 */
export function shebangConfig(firstLine: string, windows: boolean): RunConfig | null {
  const parsed = parseShebang(firstLine);
  if (!parsed) return null;
  // `#!/usr/bin/env node` yields a bare name; `#!/bin/bash` an absolute path.
  const isEnv = !parsed.interpreter.startsWith("/");
  const name = parsed.interpreter.split("/").pop() ?? parsed.interpreter;
  if (!name) return null;
  if (PYTHON.test(name)) {
    return { id: "python", name: "Python", command: ["python", ...parsed.args, "{file}"].join(" ") };
  }
  const program = windows || isEnv ? name : parsed.interpreter;
  return { id: "shebang", name: `${name} (shebang)`, command: [program, ...parsed.args, "{file}"].join(" ") };
}
