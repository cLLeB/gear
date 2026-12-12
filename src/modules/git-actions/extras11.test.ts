import { describe, expect, it } from "vitest";
import { ignoreLineFor, looksAccidental, squashMessage } from "./extras11";

describe("squashMessage", () => {
  it("keeps a single commit's subject", () => {
    expect(squashMessage("feat/x", ["feat: add x"])).toBe("feat: add x");
  });
  it("summarizes several commits", () => {
    expect(squashMessage("feat/x", ["feat: a", "fix: b"])).toBe("Merge feat/x (2 commits)\n\n* feat: a\n* fix: b\n");
  });
});

describe("looksAccidental", () => {
  it("flags secrets, dependencies and junk", () => {
    expect(looksAccidental(".env")).toMatch(/secrets/);
    expect(looksAccidental("config/.env.production")).toMatch(/secrets/);
    expect(looksAccidental("certs/server.key")).toBe("private key");
    expect(looksAccidental("node_modules/x/index.js")).toMatch(/dependency/);
    expect(looksAccidental("src/__pycache__/a.pyc")).toMatch(/dependency/);
    expect(looksAccidental(".DS_Store")).toBe("OS clutter");
  });
  it("leaves ordinary files and examples alone", () => {
    expect(looksAccidental(".env.example")).toBeNull();
    expect(looksAccidental("src/build.ts")).toBeNull();
  });
});

describe("ignoreLineFor", () => {
  it("ignores whole generated folders, else the exact file", () => {
    expect(ignoreLineFor("node_modules/x/index.js")).toBe("node_modules/");
    expect(ignoreLineFor(".env")).toBe(".env");
    expect(ignoreLineFor("config/secrets.json")).toBe("/config/secrets.json");
  });
});
