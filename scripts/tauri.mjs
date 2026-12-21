import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const repoRoot = resolve(process.cwd());
const envPath = resolve(repoRoot, ".env.build");

if (existsSync(envPath)) {
  const envContent = readFileSync(envPath, "utf8");
  for (const line of envContent.split(/\r?\n/)) {
    if (!line || line.trim().startsWith("#")) continue;
    const match = line.match(/^([^=]+)=(.*)$/);
    if (!match) continue;
    const [, key, value] = match;
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

const args = process.argv.slice(2);
const tauriArgs = args.length > 0 ? args : ["build"];

// Run the installed CLI with this Node directly. `npx tauri` broke on Windows
// with newer npm and pnpm's node_modules layout (it looked for the CLI outside
// node_modules), and skipping the shell keeps arguments intact on every OS.
const require = createRequire(resolve(repoRoot, "package.json"));
const cli = require.resolve("@tauri-apps/cli/tauri.js");

const result = spawnSync(process.execPath, [cli, ...tauriArgs], {
  stdio: "inherit",
  env: process.env,
});

if (result.error) {
  console.error(result.error);
}

process.exit(result.status ?? 1);
