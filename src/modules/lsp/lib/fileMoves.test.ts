import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ answers: [] as unknown[], on: true, calls: [] as string[], outcome: null as unknown }));
vi.mock("sonner", () => ({ toast: { loading: () => 1, dismiss: () => {} } }));
vi.mock("@/modules/ai/lib/native", () => ({ native: { readFile: async () => ({ kind: "text", content: "" }), readDir: async () => [] } }));
vi.mock("@/modules/editor/lib/activeEditor", () => ({ editorViewForPath: () => null }));
vi.mock("@/modules/settings/preferences", () => ({ usePreferencesStore: { getState: () => ({ lspCustomServers: [], lspActivation: {} }) } }));
vi.mock("@/modules/settings/useFeature", () => ({ getFeature: () => h.on }));
vi.mock("./presets", () => ({ serverForLanguage: () => null }));
vi.mock("./sessionManager", () => ({
  withServersOf: async (_p: string[], _s: unknown, run: (c: unknown) => Promise<unknown>) => {
    const out: unknown[] = [];
    for (const a of h.answers)
      out.push(
        await run({
          willRenameFiles: async () => {
            h.calls.push("ask");
            if (a instanceof Error) throw a;
            return a;
          },
          didRenameFiles: () => void h.calls.push("told"),
        }),
      );
    return out;
  },
}));
vi.mock("./workspaceEdit", () => ({
  applyEditQuietly: async () => {
    h.calls.push("edit");
    return h.outcome;
  },
}));

import { importsNote, withImports } from "./fileMoves";

const moves = [{ from: "C:\\p\\a.ts", to: "C:\\p\\b.ts" }];
const move = async () => {
  h.calls.push("move");
  return "moved";
};

beforeEach(() => {
  h.answers = [{}];
  h.on = true;
  h.calls = [];
  h.outcome = { kind: "done", paths: ["c:/p/a.ts", "C:/p/main.ts"], unsaved: [], undo: async () => void h.calls.push("undo") };
});

describe("moving files with their imports", () => {
  it("fixes imports first, then moves, and counts only the other files", async () => {
    const { result, imports } = await withImports(moves, move);
    expect(result).toBe("moved");
    await Promise.resolve();
    expect(h.calls).toEqual(["ask", "edit", "move", "told"]);
    expect(imports.files).toEqual(["C:/p/main.ts"]);
    expect(importsNote(imports)).toBe("Imports updated in main.ts.");
    await imports.undo();
    expect(h.calls[h.calls.length - 1]).toBe("undo");
  });

  it("puts imports back when the move fails", async () => {
    await expect(withImports(moves, () => Promise.reject(new Error("in use")))).rejects.toThrow("in use");
    expect(h.calls).toEqual(["ask", "edit", "undo"]);
  });

  it("moves anyway when the server can't help, and says so", async () => {
    h.answers = [new Error("no project")];
    const { result, imports } = await withImports(moves, move);
    expect(result).toBe("moved");
    expect(importsNote(imports)).toBe("Imports weren't updated: no project");
  });

  it("asks nobody when it is turned off", async () => {
    h.on = false;
    const { imports } = await withImports(moves, move);
    expect(h.calls).not.toContain("ask");
    expect(importsNote(imports)).toBeUndefined();
  });
});
