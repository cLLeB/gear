import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({}) }));
vi.mock("@/modules/terminal", () => ({ leafHasForegroundProcess: vi.fn(), leafIds: vi.fn(() => []) }));
vi.mock("@/modules/terminal/features/scrollbackPersist", () => ({ flushScrollbackBeforeQuit: vi.fn(), startScrollbackAutosave: vi.fn() }));
vi.mock("@/modules/ai/store/chatStore", () => ({ flushChatsBeforeQuit: vi.fn() }));
vi.mock("@/modules/ai/acp/history", () => ({ flushHistory: vi.fn() }));
vi.mock("@/modules/ai/acp/store", () => ({ useAcpStore: { getState: () => ({}) } }));
vi.mock("@/modules/ai/acp/EngineSwitcher", () => ({ engineLabel: (e: string) => e }));
vi.mock("@/modules/settings/preferences", () => ({ usePreferencesStore: { getState: () => ({}) } }));

import { appCloseMessage } from "./useAppCloseGuard";

describe("quitting while something is busy", () => {
  it("says a working agent will stop", () => {
    expect(appCloseMessage({ dirtyEditors: 0, busyTerminal: false, busyAgent: "Claude Code" })).toBe("Claude Code is still working. Quitting will stop it.");
    expect(appCloseMessage({ dirtyEditors: 2, busyTerminal: true, busyAgent: "Claude Code" })).toBe(
      "Claude Code is still working. Quitting will stop it, end a terminal's running process and discard the unsaved changes in 2 files.",
    );
  });
  it("keeps the terminal and unsaved-file messages", () => {
    expect(appCloseMessage({ dirtyEditors: 1, busyTerminal: false })).toBe("1 file has unsaved changes. Quitting will discard them.");
    expect(appCloseMessage({ dirtyEditors: 0, busyTerminal: true })).toBe("A terminal still has a running process. Quitting will end it.");
  });
});
