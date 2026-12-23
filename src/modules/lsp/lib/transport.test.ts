import { describe, expect, it, vi } from "vitest";

const sent: string[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: vi.fn(async (cmd: string, args: { message: string }) => {
    if (cmd === "lsp_spawn") return 1;
    // Later messages would overtake earlier ones if they were let go at once.
    await new Promise((r) => setTimeout(r, args.message === "a" ? 20 : 1));
    if (args.message === "bad") throw new Error("pipe");
    sent.push(args.message);
  }),
}));
vi.mock("@/modules/workspace", () => ({ currentWorkspaceEnv: () => ({ kind: "local" }) }));

import { TauriLspTransport } from "./transport";

describe("messages to a language server", () => {
  it("arrive in the order they were sent, past one that fails", async () => {
    const t = new TauriLspTransport();
    const errors: string[] = [];
    t.onError((e) => errors.push(e.message));
    await t.start({ command: "x", args: [], root: "/" });
    for (const m of ["a", "b", "bad", "c"]) t.send(m);
    await vi.waitFor(() => expect(sent).toEqual(["a", "b", "c"]));
    expect(errors).toEqual(["Error: pipe"]);
  });
});
