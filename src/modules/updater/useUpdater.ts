import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { flushChatsBeforeQuit } from "@/modules/ai/store/chatStore";
import { flushHistory } from "@/modules/ai/acp/history";
import { useAcpStore } from "@/modules/ai/acp/store";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useCallback, useEffect } from "react";
import { IS_LINUX } from "@/lib/platform";
import { useUpdaterStore } from "./updaterStore";

const LAST_CHECK_KEY = "Gear:updater:last-check";
const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const GITHUB_LATEST_RELEASE =
  "https://api.github.com/repos/cLLeB/gear/releases/latest";

export interface ManualUpdateInfo {
  version: string;
  currentVersion: string;
  body: string;
  releaseUrl: string;
}

export type UpdaterStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "uptodate" }
  | { kind: "available"; update: Update }
  | { kind: "manual-available"; info: ManualUpdateInfo }
  | { kind: "downloading"; downloaded: number; contentLength: number | null }
  | { kind: "ready" }
  | { kind: "error"; message: string };

function parseVersion(v: string): number[] {
  return v
    .replace(/^v/, "")
    .split("-")[0]
    .split(".")
    .map((p) => Number.parseInt(p, 10) || 0);
}

function isNewer(remote: string, current: string): boolean {
  const a = parseVersion(remote);
  const b = parseVersion(current);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

async function checkLinuxRelease(): Promise<ManualUpdateInfo | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const [current, res] = await Promise.all([
      getVersion(),
      fetch(GITHUB_LATEST_RELEASE, {
        headers: { Accept: "application/vnd.github+json" },
        signal: controller.signal,
      }),
    ]);
    if (!res.ok) {
      throw new Error(`GitHub API ${res.status}`);
    }
    const data = (await res.json()) as {
      tag_name: string;
      body?: string;
      html_url: string;
    };
    const remote = data.tag_name.replace(/^v/, "");
    if (!isNewer(remote, current)) return null;
    return {
      version: remote,
      currentVersion: current,
      body: data.body ?? "",
      releaseUrl: data.html_url,
    };
  } finally {
    clearTimeout(timeout);
  }
}

let storeBuild: Promise<boolean> | null = null;
function isStoreBuild(): Promise<boolean> {
  storeBuild ??= invoke<boolean>("is_store_build").catch(() => false);
  return storeBuild;
}

interface Options {
  /** Skip the time-based throttle on automatic startup checks. */
  manual?: boolean;
}

interface HookOptions {
  /** When false, the hook does not run an automatic check on mount. */
  autoCheck?: boolean;
}

export function useUpdater({ autoCheck = true }: HookOptions = {}) {
  const status = useUpdaterStore((s) => s.status);
  const setStatus = useUpdaterStore((s) => s.setStatus);

  const runCheck = useCallback(
    async ({ manual }: Options = {}) => {
      // Store installs are updated by the Microsoft Store, and the updater
      // plugin is left out of that build.
      if (await isStoreBuild()) return;
      if (!manual) {
        const last = Number(localStorage.getItem(LAST_CHECK_KEY) ?? 0);
        if (Date.now() - last < CHECK_INTERVAL_MS) return;
      }
      setStatus({ kind: "checking" });
      try {
        if (IS_LINUX) {
          const info = await checkLinuxRelease();
          if (info) {
            setStatus({ kind: "manual-available", info });
          } else {
            localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
            setStatus({ kind: "uptodate" });
          }
          return;
        }
        const update = await check();
        if (update) {
          setStatus({ kind: "available", update });
        } else {
          localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
          setStatus({ kind: "uptodate" });
        }
      } catch (err) {
        setStatus({ kind: "error", message: String(err) });
      }
    },
    [setStatus],
  );

  const install = useCallback(async () => {
    if (status.kind !== "available") return;
    const { update } = status;
    let total: number | null = null;
    let downloaded = 0;
    setStatus({ kind: "downloading", downloaded: 0, contentLength: null });
    try {
      // The installer closes Gear without the close guard: save every chat first.
      useAcpStore.getState().noteQuit();
      await Promise.allSettled([flushChatsBeforeQuit(), flushHistory()]);
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? null;
          setStatus({
            kind: "downloading",
            downloaded: 0,
            contentLength: total,
          });
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          setStatus({ kind: "downloading", downloaded, contentLength: total });
        } else if (event.event === "Finished") {
          setStatus({ kind: "ready" });
        }
      });
      await relaunch();
    } catch (err) {
      setStatus({ kind: "error", message: String(err) });
    }
  }, [status, setStatus]);

  const dismiss = useCallback(() => {
    setStatus({ kind: "idle" });
  }, [setStatus]);

  useEffect(() => {
    if (!autoCheck) return;
    void runCheck();
  }, [autoCheck, runCheck]);

  return { status, check: runCheck, install, dismiss };
}
