import { beforeEach, describe, expect, it, vi } from "vitest";

const files = new Map<string, string>();
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "C:\\Users\\me" }));
vi.mock("../lib/native", () => ({
  native: {
    readFile: async (p: string) => {
      if (!files.has(p)) throw new Error("ENOENT");
      return { kind: "text", content: files.get(p) };
    },
    readDirAll: async (dir: string) => {
      const seen = new Map<string, string>();
      for (const f of files.keys()) {
        if (!f.startsWith(`${dir}/`)) continue;
        const [first, ...rest] = f.slice(dir.length + 1).split("/");
        seen.set(first, rest.length ? "dir" : "file");
      }
      if (!seen.size) throw new Error("ENOENT");
      return [...seen].map(([name, kind]) => ({ name, kind }));
    },
  },
}));

import { customSubagent } from "../agents/custom";
import { tryRunSlashCommand } from "../lib/slashCommands";
import { buildSkillTools } from "../tools/skill";
import { parseFrontmatter } from "./frontmatter";
import { expandArguments, loadLibrary, skillsPrompt } from "./library";

beforeEach(() => files.clear());

describe("frontmatter", () => {
  it("reads the shapes skills use", () => {
    const { meta, body } = parseFrontmatter('---\nname: a\ndescription: >-\n  one\n  two\ntools: [Read, "Grep"]\nlist:\n  - x\n  - y\nq: "say \\"hi\\""\n---\n\n# Body\n---\nrest');
    expect(meta).toEqual({ name: "a", description: "one two", tools: ["Read", "Grep"], list: ["x", "y"], q: 'say "hi"' });
    expect(body).toBe("# Body\n---\nrest");
    expect(parseFrontmatter("just text").body).toBe("just text");
  });
});

describe("library", () => {
  it("finds skills, commands and agents, project files winning", async () => {
    files.set("C:/Users/me/.claude/skills/synced/pdf/SKILL.md", "---\nname: pdf\ndescription: Work with PDFs\n---\nUse pypdf.");
    files.set("C:/Users/me/.claude/commands/fix.md", "personal fix");
    files.set("C:/w/.claude/commands/fix.md", "---\ndescription: Fix an issue\nargument-hint: <number>\n---\nFix issue $1 on $2.");
    files.set("C:/w/.agents/skills/hidden/SKILL.md", "---\nname: hidden\ndescription: d\ndisable-model-invocation: true\n---\nx");
    files.set("C:/w/.claude/agents/reviewer.md", "---\nname: reviewer\ndescription: Reviews code\ntools: Read, Grep, Bash\nmodel: haiku\n---\nYou review.");
    const lib = await loadLibrary("C:\\w", true);
    expect(lib.commands.filter((c) => c.path).map((c) => c.name)).toEqual(["fix", "hidden", "pdf"]);
    expect(lib.commands.find((c) => c.name === "fix")).toMatchObject({ description: "Fix an issue", hint: "<number>" });
    // Only what the model may use by itself is described to it.
    expect(skillsPrompt(lib.commands)).toContain("- pdf: Work with PDFs");
    expect(skillsPrompt(lib.commands)).not.toContain("hidden");

    const out = tryRunSlashCommand('/fix 12 "main branch"');
    expect(out).toMatchObject({ kind: "send-prompt", commandName: "fix" });
    expect((out as { prompt: string }).prompt).toContain("Fix issue 12 on main branch.");
    expect(tryRunSlashCommand("/etc/hosts is wrong")).toEqual({ kind: "none" });

    const { use_skill } = buildSkillTools();
    expect(await use_skill.execute!({ name: "pdf" }, {} as never)).toMatchObject({ directory: "C:/Users/me/.claude/skills/synced/pdf", instructions: "Use pypdf." });
    expect(await use_skill.execute!({ name: "hidden" }, {} as never)).toMatchObject({ error: expect.any(String) });

    const agent = customSubagent(lib.agents[0]);
    expect(agent.tools).toEqual(["read_file", "grep", "bash_run", "bash_background", "bash_logs", "bash_list", "bash_kill", "list_directory"]);
    expect(agent).toMatchObject({ systemPrompt: "You review.", model: "haiku" });
  });
  it("adds arguments a command has no place for", () => {
    expect(expandArguments("Do it", "now")).toBe("Do it\n\nARGUMENTS: now");
    expect(expandArguments("Say $ARGUMENTS", "a b")).toBe("Say a b");
    expect(expandArguments("awk '{print $1}' costs $15", "")).toBe("awk '{print $1}' costs $15");
  });
});
