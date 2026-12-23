import { expect, it, vi } from "vitest";

vi.mock("../library/ChatLibrary", () => ({ openChatLibrary: vi.fn() }));
vi.mock("../components/UsageDialog", () => ({ openUsage: vi.fn() }));
import type { ModelInfo } from "../config";
import { matchModel, SLASH_COMMANDS } from "./slashCommands";
import { compactMessages } from "./compactChat";

const m = (id: string, label: string, provider: ModelInfo["provider"], release: string) => ({ id, label, provider, release }) as ModelInfo;
const models = [m("claude-haiku-4-5", "Claude Haiku 4.5", "anthropic", "2025-10"), m("claude-haiku-5-5", "Claude Haiku 5.5", "anthropic", "2026-10"), m("gpt-6-luna", "GPT-6 Luna", "openai", "2026-09")];

it("/model finds the newest match among providers that can be used", () => {
  const all = () => true;
  expect(matchModel("haiku", models, all)?.id).toBe("claude-haiku-5-5");
  expect(matchModel("haiku 4.5", models, all)?.id).toBe("claude-haiku-4-5");
  expect(matchModel("claude-haiku-4-5", models, all)?.id).toBe("claude-haiku-4-5");
  expect(matchModel("gpt", models, (p) => p === "anthropic")).toBeNull();
});

it("every listed command has a matching name", () => {
  for (const [k, c] of Object.entries(SLASH_COMMANDS)) expect(c).toMatchObject({ name: k, invocation: `/${k}` });
});

it("a compacted chat starts with the summary", () => {
  const [u, a] = compactMessages("- did x", "tests", 1);
  expect(u.parts[0]).toMatchObject({ text: expect.stringMatching(/Summary.*\n\(Focus: tests\)/) });
  expect(a.parts[0]).toMatchObject({ text: "- did x" });
});
