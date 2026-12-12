/**
 * The quickest thing that can run a TypeScript file here. A Deno or Bun
 * project runs with its own runtime; a project with tsx installed uses it;
 * otherwise Node 22.18+ runs .ts itself (type stripping), and only then do we
 * fall back to fetching tsx through npx.
 */

import type { InterpreterProbe } from "./interpreter";
import { searchDirs } from "./interpreter";

/** "v24.2.0" → [24, 2, 0]; null when unparseable. */
export function parseNodeVersion(text: string): [number, number, number] | null {
  const m = /v?(\d+)\.(\d+)\.(\d+)/.exec(text);
  return m ? [+m[1], +m[2], +m[3]] : null;
}

/** Type stripping without a flag: Node 22.18+, 23.6+ and every later major. */
export function nodeStripsTypes(v: [number, number, number] | null): boolean {
  if (!v) return false;
  const [major, minor] = v;
  if (major >= 24) return true;
  if (major === 23) return minor >= 6;
  if (major === 22) return minor >= 18;
  return false;
}

export type TsRunner = { runner: string; label: string };

export async function typescriptRunner(
  fileDir: string,
  workspaceRoot: string | null,
  probe: InterpreterProbe,
  nodeVersion: () => Promise<string | null>,
): Promise<TsRunner> {
  for (const dir of searchDirs(fileDir, workspaceRoot)) {
    const entries = await probe.list(dir);
    if (!entries) continue;
    const files = new Set(entries.filter((e) => !e.isDir).map((e) => e.name));
    if ((files.has("deno.json") || files.has("deno.jsonc")) && (await probe.which("deno"))) {
      return { runner: "deno run -A", label: "Deno" };
    }
    if ((files.has("bun.lock") || files.has("bun.lockb")) && (await probe.which("bun"))) {
      return { runner: "bun", label: "Bun" };
    }
    if (entries.some((e) => e.isDir && e.name === "node_modules")) {
      const bin = await probe.list(`${dir}/node_modules/.bin`);
      // npx finds the project's own copy without downloading anything.
      if (bin?.some((e) => e.name === "tsx" || e.name === "tsx.cmd")) return { runner: "npx tsx", label: "tsx" };
    }
    if (files.has("package.json")) break;
  }
  if (nodeStripsTypes(parseNodeVersion((await nodeVersion()) ?? ""))) return { runner: "node", label: "Node" };
  return { runner: "npx --yes tsx", label: "tsx" };
}
