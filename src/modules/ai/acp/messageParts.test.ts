import { describe, expect, it } from "vitest";
import { splitAttachments, unfence } from "./messageParts";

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

describe("unfence", () => {
  it("shows a tool's output without the fence around it", () => {
    expect(unfence("```console\nok\n  two\n```")).toBe("ok\n  two");
    expect(unfence("```\nExit code 1\nno page\n```\n")).toBe("Exit code 1\nno page");
    // Cut short when saved: no closing fence.
    expect(unfence("```console\npartial out")).toBe("partial out");
  });

  it("leaves other output alone", () => {
    expect(unfence('{"message":"done"}')).toBe('{"message":"done"}');
    const two = "```\na\n```\n\n```\nb\n```";
    expect(unfence(two)).toBe(two);
  });
});
