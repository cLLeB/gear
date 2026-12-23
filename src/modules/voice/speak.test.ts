import { expect, it } from "vitest";
import { chunks, toSpeech } from "./speak";

it("says the words, not the markup", () => {
  expect(toSpeech("## Done\n\nI fixed `parse()` in [config.ts](src/config.ts).\n\n```ts\nconst a = 1;\n```\n\n- **One** thing\n- See https://www.example.com/a/b\n\n| a | b |\n|---|---|")).toBe("Done.\nI fixed parse() in config.ts.\n(code) One thing\nSee example.com");
  expect(toSpeech("2 * 3 * 4 and snake_case_name")).toBe("2 * 3 * 4 and snake_case_name");
});

it("splits long text at sentences", () => {
  const c = chunks("One two three. Four five six! Seven?", 20);
  expect(c).toEqual(["One two three.", "Four five six!", "Seven?"]);
  expect(chunks("")).toEqual([]);
});
