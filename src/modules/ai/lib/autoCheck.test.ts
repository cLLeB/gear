import { beforeEach, describe, expect, it, vi } from "vitest";

const run = vi.fn();
const sent: string[] = [];
let turn = 0;
let files: string[] = [];
vi.mock("./native", () => ({ native: { runCommand: (...a: unknown[]) => run(...a) } }));
vi.mock("@/app/appBridge", () => ({ app: () => ({ workspaceRoot: () => "/w" }) }));
vi.mock("./checkpoints", () => ({ currentTurn: () => turn, filesInTurn: () => files, startTurn: () => ++turn }));
vi.mock("../acp/store", () => ({ useAcpStore: { getState: () => ({ engine: "claude", send: async (t: string) => void (turn++, sent.push(t)) }), subscribe: () => () => {} } }));
vi.mock("../store/chatStore", () => ({ useChatStore: { getState: () => ({}), subscribe: () => () => {} }, getOrCreateChat: vi.fn() }));

import { noteStopped, onTurnEnd, resetAutoCheckForTests, setCheck, useAutoCheck } from "./autoCheck";
import { checkOutput, detectChecks } from "./checkCommands";

const fail = { stdout: "", stderr: "\x1b[31merror\x1b[0m TS1", exit_code: 1, timed_out: false };
const pass = { stdout: "ok", stderr: "", exit_code: 0, timed_out: false };

beforeEach(() => {
  run.mockReset();
  sent.length = 0;
  turn = 10;
  files = ["/w/a.ts"];
  resetAutoCheckForTests();
  setCheck("/w", "npm test");
});

describe("check after edits", () => {
  it("sends failures back, then stops after three tries", async () => {
    run.mockResolvedValue(fail);
    for (let i = 0; i < 3; i++) await onTurnEnd();
    expect(run).toHaveBeenCalledTimes(3);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain("error TS1");
    expect(useAutoCheck.getState().status).toMatchObject({ state: "failed", gaveUp: true });
    // The user's own next message starts a new count.
    turn++;
    await onTurnEnd();
    expect(sent).toHaveLength(3);
  });
  it("reports a pass", async () => {
    run.mockResolvedValue(pass);
    await onTurnEnd();
    expect(useAutoCheck.getState().status).toEqual({ state: "passed", command: "npm test" });
    await onTurnEnd();
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("does nothing for turns without edits here, stopped turns, or projects without a check", async () => {
    files = [];
    await onTurnEnd();
    files = ["/elsewhere/a.ts"];
    await onTurnEnd();
    files = ["/w/a.ts"];
    noteStopped();
    await onTurnEnd();
    await onTurnEnd();
    turn++;
    setCheck("/w", null);
    await onTurnEnd();
    expect(run).not.toHaveBeenCalled();
  });
  it("drops the result when the user has moved on", async () => {
    run.mockImplementation(async () => (turn++, fail));
    await onTurnEnd();
    expect(sent).toHaveLength(0);
    expect(useAutoCheck.getState().status.state).toBe("idle");
  });
});

describe("detectChecks", () => {
  it("suggests the project's own scripts with its package manager", () => {
    const pkg = JSON.stringify({ scripts: { test: "vitest run", lint: "eslint .", "test:unit": "vitest", dev: "vite" } });
    expect(detectChecks(["package.json", "tsconfig.json", "pnpm-lock.yaml"], pkg).map((c) => c.command)).toEqual(["npx tsc --noEmit", "pnpm run lint", "pnpm run test"]);
    expect(detectChecks(["package.json"], '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}')).toEqual([]);
    expect(detectChecks(["Cargo.toml", "go.mod"], null)[0].command).toBe("cargo check");
  });
  it("keeps the end of long output", () => {
    expect(checkOutput("a".repeat(50), "END", 20)).toMatch(/left out\]\na+\nEND$/);
  });
});
