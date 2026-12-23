import { expect, it, vi } from "vitest";
vi.mock("@/modules/ai/lib/oneShot", () => ({ generateOneShot: vi.fn() }));
const { askFor, mergePrompt, readMerge } = await import("./aiMerge");

it("reads the merged lines, a refusal and bad answers", () => {
  expect(readMerge("Sure\n<merged>\n  a();\n  b();\n</merged>")).toEqual({ text: "  a();\n  b();\n" });
  expect(readMerge("<merged>\n```ts\nx\n```\n</merged>")).toEqual({ text: "x\n" });
  expect(readMerge("<merged></merged>")).toEqual({ text: "" });
  expect(readMerge("<unsure>30 or 60 seconds?</unsure>")).toEqual({ unsure: "30 or 60 seconds?" });
  expect(readMerge("<merged>\n<<<<<<< ours\na\n</merged>")).toHaveProperty("unsure");
  expect(readMerge("here you go")).toHaveProperty("unsure");
});

it("shows the code around the conflict and where the sides come from", () => {
  const doc = "one\ntwo\n<<<<<<< a\nx\n=======\ny\n>>>>>>> b\nthree\n";
  const from = doc.indexOf("<");
  const to = doc.indexOf("three");
  const p = mergePrompt(askFor(doc, { from, to, current: "x\n", incoming: "y\n", base: null } as never, "z\n", { file: "f.ts", oursLabel: "main", theirsLabel: "topic" }));
  expect(p).toContain("one\ntwo\n</before>");
  expect(p).toContain('<ours from="main">\nx\n</ours>');
  expect(p).toContain("<base>\nz\n</base>");
  expect(p).toContain("<after>\nthree");
});
