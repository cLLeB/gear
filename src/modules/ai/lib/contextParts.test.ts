import { tool } from "ai";
import { expect, it } from "vitest";
import { z } from "zod";
import { partsOf } from "./contextParts";

it("says where the room goes", async () => {
  const t = (d: string) => tool({ description: d, inputSchema: z.object({ a: z.string() }) });
  const parts = await partsOf({
    modelId: "m",
    limit: 1000,
    system: [{ name: "Rules", text: "r".repeat(400) }, { name: "Skills", text: "" }],
    tools: { grep: t("g".repeat(100)), mcp__db__query: t("q"), mcp__db__list: t("l") },
    messages: [
      { role: "user", content: [{ type: "text", text: "u".repeat(40) }] },
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "1", toolName: "grep", input: {} }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: "1", toolName: "grep", output: { type: "text", value: "x".repeat(4000) } }] },
    ],
  });
  const by = Object.fromEntries(parts.map((p) => [p.name, p]));
  expect(by.Rules.tokens).toBe(100);
  expect(by.Skills).toBeUndefined();
  expect(by["MCP servers' tools"].of).toEqual([{ name: "db", tokens: by["MCP servers' tools"].tokens }]);
  expect(by["What tools returned"].tokens).toBeGreaterThan(1000);
  expect(by["Your messages and attachments"].tokens).toBe(10);
});
