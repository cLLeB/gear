// Commands that tell whether a project still works, from the files at its root.

export interface CheckCandidate {
  command: string;
  why: string;
}

const SCRIPT_ORDER = ["typecheck", "type-check", "check", "check-types", "tsc", "lint", "test", "test:unit", "build"];

export function packageManager(files: ReadonlySet<string>): string {
  if (files.has("pnpm-lock.yaml")) return "pnpm";
  if (files.has("yarn.lock")) return "yarn";
  if (files.has("bun.lockb") || files.has("bun.lock")) return "bun";
  return "npm";
}

export function detectChecks(names: readonly string[], packageJson: string | null): CheckCandidate[] {
  const files = new Set(names);
  const out: CheckCandidate[] = [];
  if (files.has("package.json")) {
    let scripts: Record<string, string> = {};
    try {
      scripts = (JSON.parse(packageJson ?? "{}") as { scripts?: Record<string, string> }).scripts ?? {};
    } catch {
      /* not readable: offer the rest */
    }
    const pm = packageManager(files);
    for (const s of SCRIPT_ORDER) {
      // A watcher never ends, and npm's placeholder always fails.
      if (typeof scripts[s] === "string" && !/--watch\b|no test specified/.test(scripts[s]) && !/^(vitest|jest --watch)$/.test(scripts[s].trim())) out.push({ command: `${pm} run ${s}`, why: scripts[s].slice(0, 80) });
    }
    if (files.has("tsconfig.json") && !out.some((c) => /\btsc\b/.test(c.why) || /type-?check|check-types/.test(c.command))) out.unshift({ command: "npx tsc --noEmit", why: "TypeScript errors" });
  }
  if (files.has("Cargo.toml")) out.push({ command: "cargo check", why: "Compiles" }, { command: "cargo test", why: "Tests" });
  if (files.has("go.mod")) out.push({ command: "go vet ./...", why: "Compiles and vets" }, { command: "go test ./...", why: "Tests" });
  if (["pyproject.toml", "requirements.txt", "setup.py"].some((f) => files.has(f))) out.push({ command: "ruff check .", why: "Lint" }, { command: "pytest -q", why: "Tests" });
  if ([...files].some((f) => /\.(sln|csproj|slnx)$/.test(f))) out.push({ command: "dotnet build", why: "Compiles" });
  if (files.has("pom.xml")) out.push({ command: "mvn -q test", why: "Tests" });
  if (files.has("gradlew")) out.push({ command: "./gradlew check", why: "Checks" });
  if (files.has("Makefile")) out.push({ command: "make test", why: "Makefile" });
  return out;
}

/** The end of the output, where the errors are, without colour codes. */
export function checkOutput(stdout: string, stderr: string, max = 12_000): string {
  // eslint-disable-next-line no-control-regex
  const text = `${stdout}\n${stderr}`.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r\n/g, "\n").trim();
  return text.length > max ? `[…earlier output left out]\n${text.slice(-max)}` : text;
}
