import { expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
const files: Record<string, string> = {
  "/r/skills/pdf/SKILL.md": "---\nname: pdf\ndescription: Work with PDFs\n---\nDo it",
  "/r/plugins/x/commands/ship.md": "---\ndescription: Ship it\n---\nShip",
  "/r/plugins/x/agents/judge.md": "---\nname: judge\ndescription: Judges\n---\nJudge",
  "/one/SKILL.md": "---\nname: solo\ndescription: d\n---\nBody",
};
vi.mock("../lib/native", () => ({
  native: {
    readFile: async (p: string) => {
      if (files[p] === undefined) throw new Error("no");
      return { kind: "text", content: files[p] };
    },
    readDirAll: async (d: string) => {
      const inside = Object.keys(files).filter((f) => f.startsWith(`${d}/`)).map((f) => f.slice(d.length + 1).split("/"));
      return [...new Map(inside.map((p) => [p[0], { name: p[0], kind: p.length > 1 ? "dir" : "file" }])).values()];
    },
  },
}));
const { parseSource, piecesIn } = await import("./install");

it("understands the ways to name a repository", () => {
  expect(parseSource("anthropics/skills")).toEqual({ repo: "anthropics/skills" });
  expect(parseSource("https://github.com/a/b.git")).toEqual({ repo: "a/b" });
  expect(parseSource("https://github.com/a/b/tree/main/skills/pdf/")).toEqual({ repo: "a/b", ref: "main", path: "skills/pdf" });
  expect(parseSource("a/b/skills/pdf/SKILL.md")).toEqual({ repo: "a/b", path: "skills/pdf" });
  for (const bad of ["", "a", "https://evil.com/a/b", "a/b/../../x", "a/b/x;rm", "--upload-pack=x/y"]) expect(parseSource(bad), bad).toBeNull();
});

it("finds skills, commands and agents, in plugins too", async () => {
  expect((await piecesIn("/r")).map((p) => `${p.kind} ${p.name}`).sort()).toEqual(["agent judge", "command ship", "skill pdf"]);
  expect((await piecesIn("/one")).map((p) => p.name)).toEqual(["solo"]);
  expect((await piecesIn("/r/skills")).map((p) => p.name)).toEqual(["pdf"]);
});
