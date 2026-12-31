import { invoke } from "@tauri-apps/api/core";

let cached: string | undefined;
let opened: string | undefined;

export async function initLaunchDir(): Promise<void> {
  let dir = await invoke<string | null>("get_launch_dir").catch(() => null);
  if (dir) opened = dir.replace(/\\/g, "/");
  if (!dir) {
    dir = await invoke<string>("workspace_current_dir").catch(() => null);
  }
  cached = dir ? dir.replace(/\\/g, "/") : undefined;
}

export function getLaunchDir(): string | undefined {
  return cached;
}

/**
 * The folder Gear was started on ("Open in Gear", `gear <folder>`), not just
 * the folder it happened to start in. Given once, so HMR / re-mounts can't
 * open it again.
 */
export function takeOpenedFolder(): string | undefined {
  const dir = opened;
  opened = undefined;
  return dir;
}

/**
 * Drains the files passed via the OS "Open With" action (argv on
 * Linux/Windows). Drained once so HMR / re-mounts can't replay them.
 * Returns [] when the app wasn't launched with a file.
 */
export async function consumeLaunchFiles(): Promise<string[]> {
  const files = await invoke<string[]>("get_launch_files").catch(() => []);
  return files.map((f) => f.replace(/\\/g, "/"));
}
