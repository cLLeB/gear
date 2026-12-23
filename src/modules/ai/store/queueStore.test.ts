import { beforeEach, expect, it } from "vitest";
import { enqueue, hasQueued, markSteering, takeQueued, unqueue, useQueueStore } from "./queueStore";

const text = (t: string) => [{ type: "text" as const, text: t }];
beforeEach(() => useQueueStore.setState({ queued: [] }));

it("keeps each chat's messages in order", () => {
  enqueue("a", text("one"));
  enqueue("b", text("other"));
  enqueue("a", text("two"));
  expect(hasQueued("a")).toBe(true);
  expect(hasQueued(null)).toBe(false);
  expect(takeQueued("a")?.parts).toEqual(text("one"));
  unqueue(useQueueStore.getState().queued.find((q) => q.sessionId === "a")!.id);
  expect(hasQueued("a")).toBe(false);
  expect(takeQueued("b")?.parts).toEqual(text("other"));
});

it("tells the model about messages sent mid-task, only those", () => {
  const out = markSteering([
    { id: "1", role: "user", parts: text("do x") },
    { id: "2", role: "user", parts: text("use y"), metadata: { steering: true } },
  ]);
  expect(out[0].parts).toHaveLength(1);
  expect(out[1].parts[1]).toEqual(text("use y")[0]);
  expect((out[1].parts[0] as { text: string }).text).toMatch(/while you were working/);
});
