import { describe, expect, it } from "vitest";
import type { InterpreterProbe } from "./interpreter";
import { nodeStripsTypes, parseNodeVersion, typescriptRunner } from "./typescript";

type Tree = Record<string, { name: string; isDir: boolean }[]>;
const probeFor = (tree: Tree, onPath: string[] = []): InterpreterProbe => ({
  list: async (d) => tree[d] ?? null,
  which: async (p) => (onPath.includes(p) ? `/bin/${p}` : null),
});
const f = (name: string) => ({ name, isDir: false });
const d = (name: string) => ({ name, isDir: true });
const node = (v: string | null) => async () => v;

describe("node type stripping", () => {
  it("knows which versions run .ts unflagged", () => {
    expect(nodeStripsTypes(parseNodeVersion("v24.20.0"))).toBe(true);
    expect(nodeStripsTypes(parseNodeVersion("v23.6.0"))).toBe(true);
    expect(nodeStripsTypes(parseNodeVersion("v22.18.0"))).toBe(true);
    expect(nodeStripsTypes(parseNodeVersion("v22.17.1"))).toBe(false);
    expect(nodeStripsTypes(parseNodeVersion("v20.11.0"))).toBe(false);
    expect(nodeStripsTypes(parseNodeVersion("garbage"))).toBe(false);
  });
});

describe("typescriptRunner", () => {
  it("uses Deno or Bun for their projects", async () => {
    expect((await typescriptRunner("/w", "/w", probeFor({ "/w": [f("deno.json")] }, ["deno"]), node("v24.0.0"))).runner).toBe("deno run -A");
    expect((await typescriptRunner("/w/src", "/w", probeFor({ "/w": [f("bun.lock")] }, ["bun"]), node(null))).runner).toBe("bun");
  });

  it("prefers the project's installed tsx", async () => {
    const tree: Tree = { "/w": [f("package.json"), d("node_modules")], "/w/node_modules/.bin": [f("tsx.cmd")] };
    expect((await typescriptRunner("/w", "/w", probeFor(tree), node("v24.0.0"))).runner).toBe("npx tsx");
  });

  it("runs .ts with Node itself when it can, else fetches tsx", async () => {
    const tree: Tree = { "/w": [f("package.json")] };
    expect((await typescriptRunner("/w", "/w", probeFor(tree), node("v24.1.0"))).runner).toBe("node");
    expect((await typescriptRunner("/w", "/w", probeFor(tree), node("v20.0.0"))).runner).toBe("npx --yes tsx");
    expect((await typescriptRunner("/w", "/w", probeFor(tree), node(null))).runner).toBe("npx --yes tsx");
  });

  it("ignores a Deno project when deno isn't installed", async () => {
    expect((await typescriptRunner("/w", "/w", probeFor({ "/w": [f("deno.json")] }), node("v24.0.0"))).runner).toBe("node");
  });
});
