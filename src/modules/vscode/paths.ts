// Where VS Code and the editors built on it keep the user's settings.

import { homeDir } from "@tauri-apps/api/path";
import { native } from "@/modules/ai/lib/native";

export const EDITORS = [
  { name: "VS Code", dir: "Code" },
  { name: "Cursor", dir: "Cursor" },
  { name: "VS Code Insiders", dir: "Code - Insiders" },
  { name: "Windsurf", dir: "Windsurf" },
  { name: "VSCodium", dir: "VSCodium" },
] as const;

/** Every place `dir` may be, by how the home folder looks. */
export function userDirs(home: string, dir: string): string[] {
  const h = home.replace(/\\/g, "/").replace(/\/$/, "");
  if (/^[A-Za-z]:\//.test(h)) return [`${h}/AppData/Roaming/${dir}/User`];
  if (h.startsWith("/Users/")) return [`${h}/Library/Application Support/${dir}/User`];
  return [`${h}/.config/${dir}/User`];
}

export interface EditorInstall {
  name: string;
  /** Its "User" folder, with settings.json and snippets. */
  user: string;
  files: string[];
}

/** The editors with settings on this machine. */
export async function findEditors(): Promise<EditorInstall[]> {
  const home = await homeDir().catch(() => "");
  if (!home) return [];
  const found = await Promise.all(
    EDITORS.flatMap((e) =>
      userDirs(home, e.dir).map(async (user) => {
        const files = await native.readDir(user).then((l) => l.map((f) => f.name), () => null);
        return files ? { name: e.name as string, user, files } : null;
      }),
    ),
  );
  return found.filter((x) => x !== null);
}
