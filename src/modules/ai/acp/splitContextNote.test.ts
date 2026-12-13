import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/appBridge", () => ({ app: () => ({ workspaceRoot: () => null, openFile: () => {} }) }));

import { ambientNote } from "../lib/ambientContext";
import { splitContextNote } from "./AcpConversation";

describe("splitContextNote", () => {
  it("turns the open-file note into a chip", () => {
    const text = `${ambientNote({ path: "/w/src/sum.py" }, "/w")}\n\nWhat does it do?`;
    expect(splitContextNote(text)).toEqual({ context: "sum.py", rest: "What does it do?" });
  });

  it("keeps the selected range in the chip and drops the pasted code from the bubble", () => {
    const text = `${ambientNote({ path: "/w/a.py", selection: { startLine: 3, endLine: 5, text: "x = 1\ny = 2" } }, "/w")}\n\nFix this`;
    expect(splitContextNote(text)).toEqual({ context: "a.py:3-5", rest: "Fix this" });
    const one = `${ambientNote({ path: "/w/a.py", selection: { startLine: 7, endLine: 7, text: "z" } }, "/w")}\n\nHm`;
    expect(splitContextNote(one).context).toBe("a.py:7");
  });

  it("leaves ordinary messages alone", () => {
    expect(splitContextNote("(I have a question) about this")).toEqual({ context: null, rest: "(I have a question) about this" });
  });
});
