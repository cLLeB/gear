import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), Channel: class {} }));

import { settingLabel } from "./AgentSettings";
import type { ConfigOption } from "./protocol";
import { wantedSetting } from "./store";

const model: ConfigOption = {
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue: "default",
  options: [
    { value: "default", name: "Default (recommended)", description: "Opus 5.6" },
    { value: "haiku", name: "Haiku 5.5" },
  ],
};
const effort: ConfigOption = { id: "effort", name: "Effort", type: "select", currentValue: "default", options: [{ value: "default", name: "Default" }, { value: "high", name: "High" }] };

describe("agent settings", () => {
  it("names the model in use, and the effort only once it is set", () => {
    expect(settingLabel(model)).toBe("Opus 5.6");
    expect(settingLabel({ ...model, currentValue: "haiku" })).toBe("Haiku 5.5");
    expect(settingLabel(effort)).toBe("Effort");
    expect(settingLabel({ ...effort, currentValue: "high" })).toBe("High");
  });

  it("applies the user's last pick to a new session only when the agent offers it", () => {
    expect(wantedSetting(model, "haiku")).toBe("haiku");
    expect(wantedSetting(model, "default")).toBeNull();
    expect(wantedSetting(model, "gone-model")).toBeNull();
    expect(wantedSetting(model, null)).toBeNull();
    expect(wantedSetting({ id: "fast", name: "Fast mode", type: "boolean", currentValue: false }, "true")).toBe(true);
  });
});
