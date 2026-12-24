import { describe, expect, it } from "vitest";
import { endsConversation, interruptGate, nextToSay, pauseAfter, utteranceGate } from "./turns";

describe("pauseAfter", () => {
  it("waits longer when the sentence isn't finished", () => {
    expect(pauseAfter("fix the login page and")).toBeGreaterThan(pauseAfter("fix the login page"));
    expect(pauseAfter("the first one,")).toBeGreaterThan(pauseAfter("the first one."));
    expect(pauseAfter("rename it, um")).toBeGreaterThan(pauseAfter("rename it"));
    expect(pauseAfter("add a brand")).toBe(pauseAfter("yes"));
  });
});

describe("endsConversation", () => {
  it("hears only a whole goodbye", () => {
    for (const t of ["Goodbye.", "stop listening", "Okay, end the conversation", "thanks, bye", "Hang up!"]) expect(endsConversation(t), t).toBe(true);
    for (const t of ["add a goodbye message", "stop listening on port 3000", "stop", ""]) expect(endsConversation(t), t).toBe(false);
  });
});

describe("nextToSay", () => {
  it("reads whole sentences as they arrive", () => {
    const a = nextToSay("I found it. The bug is in", 0, false);
    expect(a).toEqual({ text: "I found it. ", next: 12 });
    expect(nextToSay("I found it. The bug is in the loop. Now", a.next, false).text).toBe("The bug is in the loop. ");
    expect(nextToSay("Nothing yet", 0, false)).toEqual({ text: "", next: 0 });
    expect(nextToSay("Nothing yet", 0, true)).toEqual({ text: "Nothing yet", next: 11 });
  });
  it("never starts reading a code block that is still being written", () => {
    const open = "Try this:\n```ts\nfoo(). bar();\n";
    expect(nextToSay(open, 0, false).text).toBe("Try this:\n");
    expect(nextToSay(`${open}\`\`\`\nDone. `, 0, false).text).toBe(`${open}\`\`\`\nDone. `);
  });
  it("doesn't cut at a file name or a version", () => {
    expect(nextToSay("Open src/app.ts and use 1.2.3 of", 0, false).text).toBe("");
  });
});

const run = (gate: ReturnType<typeof utteranceGate>, levels: [number, number][]) => {
  const out: [string, number][] = [];
  let now = 1;
  for (const [level, ms] of levels) for (let t = 0; t < ms; t += 50, now += 50) {
    const e = gate.feed(level, now);
    if (e) out.push([e, now]);
  }
  return out;
};

describe("SpeechGate", () => {
  it("hears one utterance, with its pauses between words", () => {
    const out = run(utteranceGate(), [[0.003, 500], [0.1, 600], [0.004, 400], [0.12, 500], [0.003, 2500]]);
    expect(out.map(([e]) => e)).toEqual(["start", "end"]);
    expect(out[1][1]).toBeGreaterThan(3300);
  });
  it("hears the end of what it only caught the middle of", () => {
    const out = run(utteranceGate(0.03), [[0.28, 700], [0.004, 2500]]);
    expect(out.map(([e]) => e)).toEqual(["end"]);
    expect(out[0][1]).toBeGreaterThan(2000);
  });
  it("ignores a steady fan and a door slam", () => {
    expect(run(utteranceGate(), [[0.03, 5000]])).toEqual([]);
    expect(run(utteranceGate(), [[0.003, 500], [0.5, 50], [0.003, 2000]])).toEqual([]);
  });
  it("isn't set off by the reply itself, but by someone talking over it", () => {
    expect(run(interruptGate(), [[0.03, 700], [0.04, 3000], [0.02, 1000]])).toEqual([]);
    expect(run(interruptGate(), [[0.03, 700], [0.035, 1500], [0.2, 500]]).map(([e]) => e)).toEqual(["start"]);
  });
});
