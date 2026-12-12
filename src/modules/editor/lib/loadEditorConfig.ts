import { native } from "@/modules/ai/lib/native";
import { type EditorConfigProps, parseEditorConfig, resolveEditorConfig } from "./editorConfig";

const MAX_LEVELS = 30;

/** Read the .editorconfig files from the file's folder upwards (to root = true) and resolve them. */
export async function loadEditorConfig(filePath: string): Promise<EditorConfigProps> {
  const configs: { dir: string; text: string }[] = [];
  let dir = filePath.replace(/\\/g, "/").replace(/\/[^/]*$/, "");
  for (let i = 0; i < MAX_LEVELS && dir; i++) {
    const r = await native.readFile(`${dir}/.editorconfig`).catch(() => null);
    if (r && r.kind === "text") {
      configs.push({ dir, text: r.content });
      if (parseEditorConfig(r.content).root) break;
    }
    const up = dir.replace(/\/[^/]*$/, "");
    if (up === dir || /^[A-Za-z]:$/.test(dir) || up === "") break;
    dir = up;
  }
  return configs.length ? resolveEditorConfig(filePath, configs) : {};
}
