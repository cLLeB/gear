import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));

import { atLeast, parseDevices, parseLogLine, parsePackages } from "./adb";

describe("adb", () => {
  it("lists USB and wireless devices", () => {
    const out = [
      "List of devices attached",
      "R58N123ABC             device usb:1-1 product:gts7lwifi model:SM_T870 device:gts7lwifi transport_id:3",
      "192.168.1.23:37121     device product:redfin model:Pixel_5 device:redfin transport_id:5",
      "adb-R58N-xyz._adb-tls-connect._tcp device product:x model:SM_T870 transport_id:7",
      "emulator-5554          unauthorized transport_id:1",
      "",
    ].join("\n");
    expect(parseDevices(out)).toEqual([
      { serial: "R58N123ABC", state: "device", model: "SM T870", product: "gts7lwifi", wireless: false },
      { serial: "192.168.1.23:37121", state: "device", model: "Pixel 5", product: "redfin", wireless: true },
      { serial: "adb-R58N-xyz._adb-tls-connect._tcp", state: "device", model: "SM T870", product: "x", wireless: true },
      { serial: "emulator-5554", state: "unauthorized", model: undefined, product: undefined, wireless: false },
    ]);
    expect(parseDevices("List of devices attached\n\n")).toEqual([]);
  });

  it("lists installed apps", () => {
    expect(parsePackages("package:com.whatsapp\npackage:app.sidepage.reader\r\n\nWARNING: linker: junk\n")).toEqual(["app.sidepage.reader", "com.whatsapp"]);
  });

  it("reads logcat lines and their level", () => {
    expect(parseLogLine("12-30 18:04:11.123  2145  2190 E AndroidRuntime: FATAL EXCEPTION: main")).toMatchObject({ level: "E", tag: "AndroidRuntime", text: "FATAL EXCEPTION: main" });
    expect(parseLogLine("--------- beginning of crash")).toMatchObject({ level: "", text: "--------- beginning of crash" });
    expect(atLeast("E", "W")).toBe(true);
    expect(atLeast("D", "W")).toBe(false);
  });
});
