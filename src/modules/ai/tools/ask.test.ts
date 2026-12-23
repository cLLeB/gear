import { beforeEach, describe, expect, it } from "vitest";
import { answerAsk, useAskStore } from "../store/askStore";
import { buildAskTools } from "./ask";

const { ask_user } = buildAskTools({ getSessionId: () => "s" } as never);
const input = { questions: [{ question: "Which database?", options: [{ label: "Postgres" }, { label: "SQLite" }] }] };
const run = (id: string, signal?: AbortSignal) => ask_user.execute!(input, { toolCallId: id, messages: [], abortSignal: signal } as never);

describe("ask_user", () => {
  beforeEach(() => useAskStore.setState({ pending: [] }));

  it("waits for the user and returns the answers", async () => {
    const p = run("1");
    expect(useAskStore.getState().pending).toHaveLength(1);
    expect(answerAsk("1", { "Which database?": "SQLite" })).toBe(true);
    expect(await p).toEqual({ answers: { "Which database?": "SQLite" } });
    expect(useAskStore.getState().pending).toHaveLength(0);
    expect(answerAsk("1", null)).toBe(false);
  });
  it("tells the model when the user skips", async () => {
    const p = run("2");
    answerAsk("2", null);
    expect(await p).toMatchObject({ skipped: true });
  });
  it("stops waiting when the run is stopped", async () => {
    const c = new AbortController();
    const p = run("3", c.signal);
    c.abort();
    await expect(p).rejects.toThrow("Stopped");
    expect(useAskStore.getState().pending).toHaveLength(0);
  });
});
