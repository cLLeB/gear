import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { aiEditOf, aiEditRestored, aiWrote, onAiEditSettled, rebaseAiEdit, settleAiEdit, settledThisTurn, useAiEdits } = await import("./aiEdits");
const { resetCheckpoints, startTurn } = await import("./checkpoints");

const P = "C:/w/a.ts";

beforeEach(() => {
  useAiEdits.setState({ files: [] });
  resetCheckpoints();
});

describe("AI edits nobody has looked at", () => {
  it("keep the text from before the first one, whatever the path looks like", () => {
    aiWrote(P, "one", "two", "gear");
    aiWrote("c:\\w\\a.ts", "two", "three", "gear");
    expect(useAiEdits.getState().files).toHaveLength(1);
    expect(aiEditOf(P)).toMatchObject({ original: "one", current: "three" });
  });

  it("are gone when the AI takes its change back", () => {
    aiWrote(P, "one\r\n", "two\r\n", "gear");
    aiWrote(P, "two\r\n", "one\n", "gear");
    expect(aiEditOf(P)).toBeUndefined();
  });

  it("start over after they were settled", () => {
    startTurn();
    const seen: string[] = [];
    const off = onAiEditSettled((p, now) => seen.push(`${p}=${now}`));
    aiWrote(P, "one", "two", "agent");
    settleAiEdit(P);
    off();
    expect(seen).toEqual([`${P}=two`]);
    expect(settledThisTurn(P)).toBe("two");
    startTurn();
    expect(settledThisTurn(P)).toBeUndefined();
    aiWrote(P, "two", "three", "agent");
    expect(aiEditOf(P)?.original).toBe("two");
  });

  it("keep the file's own line breaks when part was kept", () => {
    aiWrote(P, "a\r\nb\r\n", "A\r\nB\r\n", "gear");
    rebaseAiEdit(P, "A\nb\n", "A\nB\n");
    expect(aiEditOf(P)).toMatchObject({ original: "A\r\nb\r\n", current: "A\r\nB\r\n" });
  });

  it("follow a restore", () => {
    aiWrote(P, "one", "two", "gear");
    aiEditRestored(P, "one");
    expect(aiEditOf(P)).toBeUndefined();
    aiWrote(P, null, "new", "gear");
    aiEditRestored(P, null);
    expect(aiEditOf(P)).toBeUndefined();
  });
});
