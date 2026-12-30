// gear-android://: the Android devices adb can reach (USB and wireless
// debugging), with each one's screen, live log, app install and shell.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { cn } from "@/lib/utils";
import { IS_WINDOWS } from "@/lib/platform";
import { quoteShellArg } from "@/lib/shellQuote";
import type { EditorPaneHandle } from "@/modules/editor/EditorPane";
import { inputBox } from "@/modules/quick-pick";
import { toolPaneHandle } from "@/modules/tools/paneHandle";
import { apps, atLeast, clearData, connect, type Device, devices, findAdb, install, launch, LEVELS, type LogLine, pair, parseLogLine, pidOf, saveAdb, screenshot, stopApp, stream } from "./adb";
import { confirmPick } from "@/modules/quick-pick";

export const ANDROID_PATH = "gear-android://Android devices";

export function openAndroid(): void {
  app().openFile(ANDROID_PATH);
}

const MAX_LOG = 3000;
const btn = "rounded-md border border-border/60 px-2 py-1 text-[11.5px] hover:bg-accent disabled:opacity-50";
const TONE: Record<string, string> = { E: "text-red-500", F: "text-red-600 font-semibold", W: "text-amber-500", I: "text-foreground", D: "text-muted-foreground", V: "text-muted-foreground/70" };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// The app being worked on, per device.
const appKey = (serial: string) => `gear.android.app.${serial}`;
function savedApp(serial: string): string | null {
  try {
    return localStorage.getItem(appKey(serial));
  } catch {
    return null;
  }
}
function saveApp(serial: string, pkg: string): void {
  try {
    localStorage.setItem(appKey(serial), pkg);
  } catch {
    /* storage unavailable */
  }
}

export const AndroidPane = forwardRef<EditorPaneHandle, { path: string }>(function AndroidPane({ path }, ref) {
  const [adb, setAdb] = useState<string | null | undefined>(undefined);
  const [list, setList] = useState<Device[]>([]);
  const [serial, setSerial] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const [logging, setLogging] = useState(false);
  const [filter, setFilter] = useState("");
  const [min, setMin] = useState("I");
  const logRef = useRef<{ stop: () => void } | null>(null);
  const [installed, setInstalled] = useState<string[]>([]);
  const [pkg, setPkg] = useState<string | null>(null);
  const [onlyApp, setOnlyApp] = useState(true);
  const pending = useRef<LogLine[]>([]);
  const box = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => toolPaneHandle(path), [path]);

  const refresh = useCallback(async (at = adb) => {
    if (!at) return;
    try {
      const d = await devices(at);
      setList(d);
      setSerial((s) => (s && d.some((x) => x.serial === s) ? s : (d.find((x) => x.state === "device")?.serial ?? null)));
    } catch (e) {
      toast.error("adb couldn't list devices", { description: errorText(e) });
    }
  }, [adb]);

  useEffect(() => {
    void findAdb().then((a) => {
      setAdb(a);
      if (a) void refresh(a);
    });
    return () => logRef.current?.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lines come in bursts: draw them a few times a second.
  useEffect(() => {
    if (!logging) return;
    const id = setInterval(() => {
      if (!pending.current.length) return;
      const more = pending.current;
      pending.current = [];
      setLog((l) => [...l, ...more].slice(-MAX_LOG));
    }, 250);
    return () => clearInterval(id);
  }, [logging]);

  // The apps on the device in front, and the one last worked on there.
  useEffect(() => {
    setInstalled([]);
    setPkg(null);
    if (!adb || !serial || list.find((d) => d.serial === serial)?.state !== "device") return;
    let live = true;
    void apps(adb, serial)
      .then((all) => {
        if (!live) return;
        setInstalled(all);
        const last = savedApp(serial);
        setPkg(last && all.includes(last) ? last : null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [adb, serial, list]);

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return log.filter((l) => atLeast(l.level, min) && (!f || l.raw.toLowerCase().includes(f)));
  }, [log, filter, min]);

  useEffect(() => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  }, [shown.length]);

  const chooseAdb = async () => {
    const v = await inputBox({ title: "Where is adb?", placeholder: IS_WINDOWS ? "C:\\Android\\Sdk\\platform-tools\\adb.exe" : "/path/to/platform-tools/adb", value: adb ?? "", prompt: "The full path to adb from the Android SDK's platform-tools." });
    if (v === undefined) return;
    saveAdb(v.trim() || null);
    const a = await findAdb();
    setAdb(a);
    if (a) void refresh(a);
    else toast.error("adb wasn't found there");
  };

  const act = async (label: string, f: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await f();
    } catch (e) {
      toast.error(`${label} failed`, { description: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const doConnect = () =>
    act("Connect", async () => {
      const at = await inputBox({ title: "Connect over Wi-Fi", placeholder: "192.168.1.23:37121", prompt: "The address and port on the device's Wireless debugging screen." });
      if (!at?.trim() || !adb) return;
      toast.success(await connect(adb, at.trim()));
      await refresh();
    });

  const doPair = () =>
    act("Pair", async () => {
      const at = await inputBox({ title: "Pair a device", placeholder: "192.168.1.23:41235", prompt: "From Wireless debugging → Pair device with pairing code: the address and port shown there." });
      if (!at?.trim() || !adb) return;
      const code = await inputBox({ title: "Pairing code", placeholder: "123456" });
      if (!code?.trim()) return;
      toast.success(await pair(adb, at.trim(), code.trim()));
      await refresh();
    });

  const doShot = () => act("Screenshot", async () => serial && adb && setShot(await screenshot(adb, serial)));

  const doInstall = () =>
    act("Install", async () => {
      if (!adb || !serial) return;
      const apk = await inputBox({ title: "Install an app", placeholder: "C:\\…\\app-debug.apk", prompt: "The full path to the .apk file." });
      if (!apk?.trim()) return;
      const t = toast.loading("Installing…");
      try {
        toast.success(await install(adb, serial, apk.trim().replace(/^"|"$/g, "")));
      } finally {
        toast.dismiss(t);
      }
    });

  const shell = () => {
    if (!adb || !serial) return;
    app().openTerminal({ command: `${IS_WINDOWS ? "& " : ""}${quoteShellArg(adb)} -s ${quoteShellArg(serial)} shell` });
  };

  const stopLog = () => {
    logRef.current?.stop();
    logRef.current = null;
    setLogging(false);
  };

  /** Streams the device's log, or only the app's (its process changes on each start). */
  const startLog = async (only = onlyApp && !!pkg) => {
    if (!adb || !serial) return;
    stopLog();
    let pid: string | null = null;
    if (only && pkg) {
      pid = await pidOf(adb, serial, pkg);
      if (!pid) {
        toast.info(`${pkg} isn't running`, { description: "Launch it, and its log follows." });
        return;
      }
    }
    setLog([]);
    pending.current = [];
    setLogging(true);
    logRef.current = stream(
      adb,
      ["-s", serial, "logcat", "-v", "threadtime", "-T", "200", ...(pid ? [`--pid=${pid}`] : [])],
      (line) => pending.current.push(parseLogLine(line)),
      () => setLogging(false),
    );
  };

  const toggleLog = () => (logging ? stopLog() : void startLog());

  const pickApp = (p: string) => {
    setPkg(p || null);
    if (p && serial) saveApp(serial, p);
  };

  const appAct = (label: string, f: (adb: string, serial: string, pkg: string) => Promise<void>, relog = false) =>
    act(label, async () => {
      if (!adb || !serial || !pkg) return;
      await f(adb, serial, pkg);
      // A new process: follow its log.
      if (relog && logging && onlyApp) setTimeout(() => void startLog(true), 1500);
    });

  const restart = () =>
    appAct(
      "Restart",
      async (a, s, p) => {
        await stopApp(a, s, p);
        await launch(a, s, p);
      },
      true,
    );

  const clear = () =>
    appAct("Clear data", async (a, s, p) => {
      if (!(await confirmPick(`Erase all of ${p}'s data on this device?`, "Clear data", "Its files, settings and sign-ins are deleted, as Settings → Storage → Clear data does."))) return;
      await clearData(a, s, p);
      toast.success(`${p}'s data was cleared`);
    });

  const current = list.find((d) => d.serial === serial);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden p-4 text-[12.5px]" data-android-pane>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-2 text-[14px] font-semibold">Android devices</h2>
        <button type="button" className={btn} onClick={() => void refresh()} disabled={!adb}>
          Refresh
        </button>
        <button type="button" className={btn} onClick={doConnect} disabled={!adb || !!busy}>
          Connect over Wi-Fi…
        </button>
        <button type="button" className={btn} onClick={doPair} disabled={!adb || !!busy}>
          Pair…
        </button>
        <span className="ml-auto truncate text-[11px] text-muted-foreground" title={adb ?? undefined}>
          {adb === undefined ? "Looking for adb…" : adb ? `adb: ${adb}` : "adb wasn't found."}{" "}
          <button type="button" className="underline hover:text-foreground" onClick={() => void chooseAdb()}>
            {adb ? "Change" : "Choose adb…"}
          </button>
        </span>
      </div>

      {adb && (
        <div className="flex flex-wrap gap-1.5" data-android-devices>
          {list.length === 0 && <span className="text-muted-foreground">No devices. Plug one in with USB debugging on, or connect over Wi-Fi.</span>}
          {list.map((d) => (
            <button key={d.serial} type="button" onClick={() => setSerial(d.serial)} className={cn("rounded-lg border px-2.5 py-1.5 text-left", d.serial === serial ? "border-primary bg-primary/10" : "border-border/60 hover:bg-accent")} data-android-device={d.serial}>
              <div className="font-medium">{d.model ?? d.serial}</div>
              <div className="text-[10.5px] text-muted-foreground">
                {d.wireless ? "Wi-Fi" : "USB"} · {d.state === "device" ? "ready" : d.state === "unauthorized" ? "allow USB debugging on the device" : d.state}
              </div>
            </button>
          ))}
        </div>
      )}

      {current && current.state === "device" && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={btn} onClick={doShot} disabled={!!busy}>
            {busy === "Screenshot" ? "Taking…" : "Screenshot"}
          </button>
          <button type="button" className={btn} onClick={toggleLog}>
            {logging ? "Stop log" : "Live log"}
          </button>
          <button type="button" className={btn} onClick={doInstall} disabled={!!busy}>
            Install APK…
          </button>
          <button type="button" className={btn} onClick={shell}>
            Shell
          </button>
        </div>
      )}

      {current && current.state === "device" && installed.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-android-app>
          <select value={pkg ?? ""} onChange={(e) => pickApp(e.target.value)} className="h-7 max-w-72 rounded-md border border-border/60 bg-background px-1 text-[12px]" title="The app you are working on">
            <option value="">App…</option>
            {installed.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <button type="button" className={btn} onClick={() => void appAct("Launch", launch, true)} disabled={!pkg || !!busy}>
            Launch
          </button>
          <button type="button" className={btn} onClick={() => void restart()} disabled={!pkg || !!busy}>
            Restart
          </button>
          <button type="button" className={btn} onClick={() => void appAct("Stop", stopApp)} disabled={!pkg || !!busy}>
            Stop
          </button>
          <button type="button" className={btn} onClick={() => void clear()} disabled={!pkg || !!busy}>
            Clear data…
          </button>
          <label className="ml-2 flex items-center gap-1 text-[11.5px]" title="Show only this app's log">
            <input
              type="checkbox"
              checked={onlyApp}
              onChange={(e) => {
                setOnlyApp(e.target.checked);
                if (logging) void startLog(e.target.checked && !!pkg);
              }}
            />
            Only this app's log
          </label>
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-3">
        {shot && (
          <div className="flex w-64 shrink-0 flex-col gap-1">
            <img src={`data:image/png;base64,${shot}`} alt="Device screen" className="max-h-full rounded-lg border border-border/60 object-contain" data-android-shot />
            <button type="button" className="self-start text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setShot(null)}>
              Close
            </button>
          </div>
        )}
        {(logging || log.length > 0) && (
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter (tag, text, package)…" className="h-7 min-w-0 flex-1 rounded-md border border-border/60 bg-background px-2 text-[12px] outline-none" />
              <select value={min} onChange={(e) => setMin(e.target.value)} className="h-7 rounded-md border border-border/60 bg-background px-1 text-[12px]" title="Lowest level shown">
                {LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {{ V: "Verbose", D: "Debug", I: "Info", W: "Warning", E: "Error", F: "Fatal" }[l]}
                  </option>
                ))}
              </select>
              <span className="text-[10.5px] text-muted-foreground">{shown.length} lines</span>
            </div>
            <div ref={box} className="min-h-0 flex-1 overflow-auto rounded-lg border border-border/60 bg-muted/30 p-2 font-mono text-[11px] leading-[1.45]" data-android-log>
              {shown.map((l, i) => (
                <div key={i} className={cn("whitespace-pre-wrap break-all", TONE[l.level])}>
                  {l.level ? (
                    <>
                      <span className="opacity-60">{l.level}</span> <span className="font-medium">{l.tag}</span>: {l.text}
                    </>
                  ) : (
                    l.raw
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

export const ANDROID_ACTIONS = [{ id: "android.open", label: "Android: Devices, screen and live log", keywords: ["adb", "android", "phone", "tablet", "logcat", "device", "wireless debugging", "apk", "screenshot"], run: openAndroid }];
