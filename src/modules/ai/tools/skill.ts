import { tool, type Tool } from "ai";
import { z } from "zod";
import { useLibrary } from "../custom/library";
import { native } from "../lib/native";

/** use_skill, when the user has skills the model may pick. */
export function buildSkillTools(): Record<string, Tool> {
  const names = useLibrary.getState().commands.filter((c) => c.kind === "skill" && c.forModel).map((c) => c.name);
  if (!names.length) return {};
  return {
    use_skill: tool({
      description: "Load one of the user's skills: its full instructions and the files that come with it. Follow the instructions after loading.",
      inputSchema: z.object({ name: z.string().describe("Skill name from the SKILLS list.") }),
      execute: async ({ name }) => {
        const s = useLibrary.getState().commands.find((c) => c.kind === "skill" && c.forModel && c.name === name);
        if (!s?.dir) return { error: `no skill named ${name}`, available: names };
        const files = await native.readDirAll(s.dir).then((e) => e.map((x) => x.name).filter((n) => n !== "SKILL.md"), () => []);
        return { name, directory: s.dir, files, instructions: s.body };
      },
    }),
  };
}
