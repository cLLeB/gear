import { describe, expect, it, vi } from "vitest";

vi.mock("@/modules/agents/lib/route", () => ({ routeAgentNotification: vi.fn() }));
vi.mock("@/modules/agents/lib/useWindowFocus", () => ({ useWindowFocus: () => true }));
vi.mock("./store", () => ({ useAcpStore: Object.assign(() => null, { getState: () => ({}) }) }));

import { finishedBody } from "./AcpNotificationsBridge";

describe("agent finished notification", () => {
  it("uses the first line of the reply, without markdown", () => {
    expect(finishedBody("**Fixed** the `1/0` in boom.py.\n\nDetails…")).toBe("Fixed the 1/0 in boom.py.");
    expect(finishedBody("")).toBe("Your task is ready");
    expect(finishedBody("x".repeat(200))).toHaveLength(120);
  });
});
