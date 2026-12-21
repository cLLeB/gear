import { describe, expect, it } from "vitest";
import { fetchUpstreamBodies, mergeGitignore } from "./templates";
import { FILE_TEMPLATES } from "./projectTools";
import { TEMPLATES } from "../containers/model";
import { currentVersions } from "@/lib/versions";

const fakeFetch = (files: Record<string, string>) =>
  (async (url: string) => {
    const name = String(url).replace(/^.*\/main\//, "");
    return name in files ? new Response(files[name]) : new Response("nope", { status: 404 });
  }) as unknown as typeof fetch;

describe("official .gitignore templates", () => {
  it("uses github/gitignore's text and drops its comments", async () => {
    const bodies = await fetchUpstreamBodies(["rust", "go"], fakeFetch({ "Rust.gitignore": "# Generated\r\ntarget/\nCargo.lock\n" }));
    expect(bodies).toEqual({ rust: "# Generated\ntarget/\nCargo.lock\n" });
    const { content, added } = mergeGitignore("target/\n", ["rust", "go"], bodies);
    expect(added).toBeGreaterThan(1);
    expect(content).toContain("# Rust\nCargo.lock\n");
    expect(content).not.toContain("# Generated");
    // Go was unreachable: its built-in body is used.
    expect(content).toContain("# Go\n*.exe");
  });
});

describe("templates use current versions", () => {
  const v = currentVersions();
  it("Dockerfiles and CI", () => {
    const body = (id: string) => FILE_TEMPLATES.find((t) => t.id === id)!.body("x");
    expect(body("dockerfile-node")).toContain(`FROM node:${v.node}-alpine`);
    expect(body("dockerfile-python")).toContain(`FROM python:${v.python}-slim`);
    expect(body("compose")).toContain(`image: postgres:${v.postgres}`);
    expect(body("gha-node")).toContain(`uses: actions/checkout@${v.actions["actions/checkout"]}`);
    expect(body("gha-python")).toContain(`python: [${v.pythonMatrix.map((p) => `"${p}"`).join(", ")}]`);
  });
  it("dev containers track the image's current runtime", () => {
    expect(TEMPLATES.find((t) => t.id === "node")!.config.image).toBe("mcr.microsoft.com/devcontainers/typescript-node:1");
    expect(TEMPLATES.find((t) => t.id === "base")!.config.image).toBe(`mcr.microsoft.com/devcontainers/base:${v.debian.toLowerCase()}`);
  });
});
