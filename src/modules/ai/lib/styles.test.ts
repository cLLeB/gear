import { expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const { allStyles, stylePrompt } = await import("./styles");
const { lastGroup, outcome } = await import("./compareRuns");
const { useChatStore } = await import("../store/chatStore");

it("lets the user's own style replace a built-in one", () => {
  const own = [{ name: "brief", description: "", prompt: "mine" }];
  expect(allStyles(own).filter((s) => /brief/i.test(s.name))).toEqual(own);
  expect(stylePrompt(own, "brief")).toContain("mine");
  expect(stylePrompt(own, "")).toBe("");
  expect(stylePrompt(own, "gone")).toBe("");
});

it("reads the outcome of a run", () => {
  expect(outcome([{ id: "1", role: "assistant", parts: [{ type: "text", text: "first" }, { type: "tool-edit" }, { type: "text", text: "last" }, { type: "text", text: " " }] }] as never)).toEqual({ text: "last", tools: 1 });
});

it("finds the newest comparison with something to compare", () => {
  const s = (id: string, group?: string) => ({ id, title: id, createdAt: 0, updatedAt: 0, group });
  useChatStore.setState({ sessions: [s("a", "c1"), s("b", "c1"), s("c", "c2"), s("d")] });
  expect(lastGroup()).toBe("c1");
});
