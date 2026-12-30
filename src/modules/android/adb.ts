// Android devices through adb: which are connected, their screen, their log,
// installing an app. adb runs directly (no shell), through the same process
// host the AI agents use.

import { Channel, invoke } from "@tauri-apps/api/core";
import { IS_WINDOWS } from "@/lib/platform";
import { currentWorkspaceEnv } from "@/modules/workspace";

const PATH_KEY = "gear.android.adb";

export interface Device {
  serial: string;
  /** "device" when usable; "unauthorized", "offline"… otherwise. */
  state: string;
  model?: string;
  product?: string;
  /** Connected over the network (wireless debugging), not USB. */
  wireless: boolean;
}

export interface LogLine {
  level: string;
  tag: string;
  text: string;
  raw: string;
}

/** `adb devices -l` as a list. */
export function parseDevices(out: string): Device[] {
  return out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("List of devices") && !l.startsWith("*"))
    .flatMap((l) => {
      const [serial, state, ...rest] = l.split(/\s+/);
      if (!serial || !state) return [];
      const field = (k: string) => rest.find((r) => r.startsWith(`${k}:`))?.slice(k.length + 1);
      return [{ serial, state, model: field("model")?.replace(/_/g, " "), product: field("product"), wireless: /:\d+$/.test(serial) || serial.includes("._adb-tls-connect.") }];
    });
}

const LEVEL = /^\d\d-\d\d\s+\d\d:\d\d:\d\d\.\d+\s+\d+\s+\d+\s+([VDIWEF])\s+(.*?):\s?(.*)$/;

/** One line of `adb logcat -v threadtime`. */
export function parseLogLine(raw: string): LogLine {
  const m = LEVEL.exec(raw);
  return m ? { level: m[1], tag: m[2].trim(), text: m[3], raw } : { level: "", tag: "", text: raw, raw };
}

export const LEVELS = ["V", "D", "I", "W", "E", "F"] as const;
export const atLeast = (level: string, min: string) => !level || LEVELS.indexOf(level as never) >= LEVELS.indexOf(min as never);

export function savedAdb(): string | null {
  try {
    return localStorage.getItem(PATH_KEY);
  } catch {
    return null;
  }
}

export function saveAdb(path: string | null): void {
  try {
    if (path) localStorage.setItem(PATH_KEY, path);
    else localStorage.removeItem(PATH_KEY);
  } catch {
    /* storage unavailable */
  }
}

const exists = (path: string) => invoke("fs_stat", { path, workspace: currentWorkspaceEnv() }).then(() => true, () => false);

/** adb: the one the user chose, the SDK's (ANDROID_HOME, the usual folder), or on PATH. */
export async function findAdb(): Promise<string | null> {
  const chosen = savedAdb();
  if (chosen && (await exists(chosen))) return chosen;
  const exe = IS_WINDOWS ? "adb.exe" : "adb";
  const env = await invoke<Record<string, string>>("acp_env_vars", { names: ["ANDROID_HOME", "ANDROID_SDK_ROOT", "LOCALAPPDATA", "HOME"] }).catch(() => ({}) as Record<string, string>);
  const sdks = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, env.LOCALAPPDATA && `${env.LOCALAPPDATA}/Android/Sdk`, env.HOME && `${env.HOME}/Library/Android/sdk`, env.HOME && `${env.HOME}/Android/Sdk`].filter(Boolean) as string[];
  for (const sdk of sdks) {
    const p = `${sdk.replace(/[\\/]+$/, "")}/platform-tools/${exe}`;
    if (await exists(p)) return p;
  }
  return (await invoke<string | null>("lsp_detect", { command: "adb" }).catch(() => null)) ? "adb" : null;
}

let seq = 0;
const nextId = () => `adb-${Date.now().toString(36)}-${++seq}`;

type Output = { kind: "message"; line: string } | { kind: "log"; line: string } | { kind: "exit"; code: number | null; stderr: string[] };

/** Runs adb and returns what it printed once it ends (or is stopped after `timeoutMs`). */
export async function run(adb: string, args: string[], timeoutMs = 30_000): Promise<{ out: string; err: string; code: number | null }> {
  const id = nextId();
  const out: string[] = [];
  const err: string[] = [];
  return new Promise((resolve, reject) => {
    const ch = new Channel<Output>();
    const timer = setTimeout(() => void invoke("acp_stop", { id }).catch(() => {}), timeoutMs);
    ch.onmessage = (m) => {
      if (m.kind === "message") out.push(m.line);
      else if (m.kind === "log") err.push(m.line);
      else {
        clearTimeout(timer);
        // Ended: let the process host forget it.
        void invoke("acp_stop", { id }).catch(() => {});
        resolve({ out: out.join("\n"), err: (err.length ? err : m.stderr).join("\n"), code: m.code });
      }
    };
    invoke("acp_start", { id, program: adb, args, cwd: null, env: null, onOutput: ch }).catch((e) => {
      clearTimeout(timer);
      reject(e instanceof Error ? e : new Error(String(e)));
    });
  });
}

/** Runs adb until stopped, handing over each line it prints. */
export function stream(adb: string, args: string[], onLine: (line: string) => void, onEnd: (code: number | null) => void): { stop: () => void } {
  const id = nextId();
  const ch = new Channel<Output>();
  ch.onmessage = (m) => {
    if (m.kind === "message") onLine(m.line);
    else if (m.kind === "exit") {
      void invoke("acp_stop", { id }).catch(() => {});
      onEnd(m.code);
    }
  };
  void invoke("acp_start", { id, program: adb, args, cwd: null, env: null, onOutput: ch }).catch(() => onEnd(null));
  return { stop: () => void invoke("acp_stop", { id }).catch(() => {}) };
}

const ok = (r: { out: string; err: string; code: number | null }) => {
  if (r.code !== 0) throw new Error((r.err || r.out).trim() || `adb exited with ${r.code}`);
  return r.out;
};

export async function devices(adb: string): Promise<Device[]> {
  return parseDevices(ok(await run(adb, ["devices", "-l"], 15_000)));
}

/** Wireless debugging: `host:port` from the device's Wireless debugging screen. */
export async function connect(adb: string, hostPort: string): Promise<string> {
  const out = ok(await run(adb, ["connect", hostPort], 20_000));
  if (/cannot|failed|unable/i.test(out)) throw new Error(out.trim());
  return out.trim();
}

/** Pairs once with the code from "Pair device with pairing code". */
export async function pair(adb: string, hostPort: string, code: string): Promise<string> {
  const out = ok(await run(adb, ["pair", hostPort, code], 30_000));
  if (/fail/i.test(out)) throw new Error(out.trim());
  return out.trim();
}

/** The device's screen as a PNG, base64. */
export async function screenshot(adb: string, serial: string): Promise<string> {
  const { appCacheDir } = await import("@tauri-apps/api/path");
  const local = `${(await appCacheDir()).replace(/\\/g, "/").replace(/\/+$/, "")}/android-screen.png`;
  ok(await run(adb, ["-s", serial, "shell", "screencap", "-p", "/sdcard/gear-screen.png"], 20_000));
  ok(await run(adb, ["-s", serial, "pull", "/sdcard/gear-screen.png", local], 30_000));
  void run(adb, ["-s", serial, "shell", "rm", "/sdcard/gear-screen.png"], 10_000).catch(() => {});
  const r = await invoke<{ data: string }>("fs_read_bytes", { path: local, maxBytes: null, workspace: currentWorkspaceEnv() });
  return r.data;
}

/** The device's recent log, newest last; only one process's with `pid`. */
export async function recentLog(adb: string, serial: string, lines = 300, min = "W", pid?: string): Promise<LogLine[]> {
  const out = ok(await run(adb, ["-s", serial, "logcat", "-d", "-v", "threadtime", "-t", String(lines * 4), ...(pid ? [`--pid=${pid}`] : [])], 30_000));
  return out
    .split(/\r?\n/)
    .map(parseLogLine)
    .filter((l) => l.level && atLeast(l.level, min))
    .slice(-lines);
}

export async function install(adb: string, serial: string, apk: string): Promise<string> {
  return ok(await run(adb, ["-s", serial, "install", "-r", apk], 300_000)).trim();
}

/** `pm list packages` as package names, sorted. */
export function parsePackages(out: string): string[] {
  return out
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^package:/, ""))
    .filter((p) => /^[A-Za-z][\w.]*$/.test(p))
    .sort();
}

/** The apps the user installed (not the system's). */
export async function apps(adb: string, serial: string): Promise<string[]> {
  return parsePackages(ok(await run(adb, ["-s", serial, "shell", "pm", "list", "packages", "-3"], 30_000)));
}

/** The app's process id, or null when it isn't running. */
export async function pidOf(adb: string, serial: string, pkg: string): Promise<string | null> {
  const r = await run(adb, ["-s", serial, "shell", "pidof", pkg], 15_000);
  return /^\d+/.exec(r.out.trim())?.[0] ?? null;
}

/** Starts the app's main screen. */
export async function launch(adb: string, serial: string, pkg: string): Promise<void> {
  const out = ok(await run(adb, ["-s", serial, "shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1"], 30_000));
  if (/No activities found|aborted/i.test(out)) throw new Error(`${pkg} has no screen to open`);
}

export async function stopApp(adb: string, serial: string, pkg: string): Promise<void> {
  ok(await run(adb, ["-s", serial, "shell", "am", "force-stop", pkg], 15_000));
}

/** Erases the app's data, as Settings → Storage → Clear data does. */
export async function clearData(adb: string, serial: string, pkg: string): Promise<void> {
  const out = ok(await run(adb, ["-s", serial, "shell", "pm", "clear", pkg], 30_000));
  if (!/success/i.test(out)) throw new Error(out.trim() || "the device refused");
}
