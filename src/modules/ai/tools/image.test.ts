import { expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
const { newest, pickImageModels, typeOf } = await import("../lib/imageModels");
const { withEnding } = await import("./image");

it("finds the picture models among all models", () => {
  expect(pickImageModels("openai", [{ id: "gpt-6", created: 9 }, { id: "gpt-image-9", created: 2 }, { id: "dall-e-3", created: 1 }]).map((m) => m.model)).toEqual(["gpt-image-9", "dall-e-3"]);
  expect(
    pickImageModels("google", [
      { name: "models/imagen-9", supportedGenerationMethods: ["predict"] },
      { name: "models/gemini-9-flash-image", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-9-pro", supportedGenerationMethods: ["generateContent"] },
    ]).map((m) => m.model),
  ).toEqual(["imagen-9", "gemini-9-flash-image"]);
});

it("puts the newest finished model first", () => {
  const g = (model: string) => ({ provider: "google" as const, model });
  expect([g("gemini-3-image-preview"), g("imagen-4"), g("gemini-2.5-flash-image")].sort(newest).map((m) => m.model)).toEqual(["gemini-2.5-flash-image", "gemini-3-image-preview", "imagen-4"]);
});

it("gives the file the ending of what came back", () => {
  expect(typeOf("/9j/4AAQ")).toBe("image/jpeg");
  expect(withEnding("a/b.png", "jpg")).toBe("a/b.jpg");
  expect(withEnding("a/b.jpeg", "jpg")).toBe("a/b.jpeg");
  expect(withEnding("a/hero", "png")).toBe("a/hero.png");
});
