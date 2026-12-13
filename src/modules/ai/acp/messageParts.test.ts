import { describe, expect, it } from "vitest";
import { splitAttachments } from "./messageParts";

describe("splitAttachments", () => {
  it("turns attached files and selections into chips and keeps the typed words", () => {
    const sent = '<file name="run output" mediaType="text/plain">\n$ python boom.py\nZeroDivisionError\n</file>\n\n<selection source="terminal">\nls -la\n</selection>\n\nFind the cause and fix it.';
    expect(splitAttachments(sent)).toEqual({
      attachments: [
        { name: "run output", text: "$ python boom.py\nZeroDivisionError" },
        { name: "terminal selection", text: "ls -la" },
      ],
      rest: "Find the cause and fix it.",
    });
  });

  it("leaves plain messages alone", () => {
    expect(splitAttachments("why does this crash?")).toEqual({ attachments: [], rest: "why does this crash?" });
  });
});
