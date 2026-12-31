import { expect, it } from "vitest";
import { newerVersion } from "./agents";

it("compares adapter versions", () => {
  expect(newerVersion("0.12.0", "0.11.9")).toBe(true);
  expect(newerVersion("0.10.0", "0.9.12")).toBe(true);
  expect(newerVersion("1.0.0", "1.0.0")).toBe(false);
  expect(newerVersion("1.0.0", "1.0.0-beta.2")).toBe(true);
  expect(newerVersion("0.120.1", "0.121.0")).toBe(false);
});
