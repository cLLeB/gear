import { EditorState, type Extension } from "@codemirror/state";
import { autocompletion } from "@codemirror/autocomplete";
import { languageServerWithTransport } from "codemirror-languageserver";
import { describe, expect, it, vi } from "vitest";
import { userDirs } from "@/modules/vscode/paths";
import { addToOverride, snippetSource, snippetsFor, typedPrefix, vscodeLanguage } from "./library";

vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "" }));

describe("snippets on offer", () => {
  it("expand on a whole prefix, the longest first", () => {
    expect(typedPrefix("  clg", ["lg", "clg"])).toBe("clg");
    expect(typedPrefix("catalog", ["log"])).toBeNull();
    expect(typedPrefix("console.log", ["log"])).toBeNull();
    expect(typedPrefix("a !x", ["!x"])).toBe("!x");
  });
  it("are those of the file's language", () => {
    expect(vscodeLanguage("/a/b.tsx", "typescript")).toBe("typescriptreact");
    const names = (p: string, l: string) => snippetsFor(p, l).map((s) => s.name);
    expect(names("a.ts", "typescript")).toContain("useEffect");
    expect(names("a.py", "python")).not.toContain("useEffect");
  });
  it("still complete when a language server fixes the list of sources", () => {
    const source = snippetSource(() => "a.ts", () => "typescript");
    const ext = languageServerWithTransport({ client: {} as never, transport: {} as never, rootUri: null, workspaceFolders: null, documentUri: "", languageId: "" });
    expect(addToOverride(ext, source)).toBe(true);
    // What the editor reads is the list that was added to.
    const own = autocompletion({ override: [] }) as Extension;
    expect(addToOverride(own, source)).toBe(true);
    expect(() => EditorState.create({ extensions: own })).not.toThrow();
  });
  it("looks where each system keeps VS Code's settings", () => {
    expect(userDirs("C:\\Users\\me", "Code")).toEqual(["C:/Users/me/AppData/Roaming/Code/User"]);
    expect(userDirs("/Users/me", "Cursor")[0]).toBe("/Users/me/Library/Application Support/Cursor/User");
    expect(userDirs("/home/me", "Code")[0]).toBe("/home/me/.config/Code/User");
  });
});
