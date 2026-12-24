import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  files: {} as Record<string, string>,
  changed: (_: string[]) => {},
  commands: [] as string[],
  report: "",
  hold: null as null | Promise<void>,
}));
const said = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: said }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (_: string, a: { path: string }) => {
    if (!(a.path in h.files)) throw new Error("missing");
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/path", () => ({ appCacheDir: async () => "/cache" }));
vi.mock("@/app/appBridge", () => ({ app: () => ({ workspaceRoot: () => "/ws" }) }));
vi.mock("@/modules/workspace/env", () => ({ currentWorkspaceEnv: () => null }));
vi.mock("@/modules/debug/store", () => ({ pythonFor: async () => null, resolveForWorkspace: vi.fn(), startDebugging: vi.fn() }));
vi.mock("@/modules/explorer/lib/watch", () => ({
  watchAdd: vi.fn(),
  watchRemove: vi.fn(),
  listenFsChanged: async (f: (p: string[]) => void) => {
    h.changed = f;
    return () => {};
  },
}));
vi.mock("@/modules/ai/lib/native", () => ({
  native: {
    readFile: async (p: string) => {
      if (p.startsWith("/cache")) return { kind: "text", content: h.report };
      if (!(p in h.files)) throw new Error("missing");
      return { kind: "text", content: h.files[p] };
    },
    glob: async () => ({ hits: Object.keys(h.files).map((p) => ({ path: p, rel: p.slice(4) })) }),
    createDir: async () => {},
    runCommand: async (line: string) => {
      h.commands.push(line);
      await h.hold;
      return { stdout: "", stderr: "", exit_code: 0 };
    },
  },
}));

import type { Framework } from "./model";
import { useTestingStore } from "./store";
import { frameworksFor, pytestFilesFor, stopTestWatch, toggleTestWatch } from "./watch";

const report = (status: string) => JSON.stringify({ testResults: [{ name: "/ws/src/sum.test.ts", assertionResults: [{ ancestorTitles: [], title: "adds", status, failureMessages: status === "failed" ? ["nope"] : [] }] }] });
const settle = () => vi.advanceTimersByTimeAsync(2000);

beforeEach(() => {
  vi.useFakeTimers();
  h.files = { "/ws/package.json": '{"devDependencies":{"vitest":"1"}}', "/ws/src/sum.ts": "1", "/ws/src/sum.test.ts": 'it("adds", () => {});' };
  h.commands = [];
  h.hold = null;
  h.report = report("passed");
  useTestingStore.setState({ files: [], results: {}, running: null });
  for (const f of Object.values(said)) f.mockClear();
});
afterEach(() => {
  stopTestWatch();
  vi.useRealTimers();
});

it("knows which tests a file can break", () => {
  const all = new Set<Framework>(["vitest", "pytest", "go", "cargo"]);
  expect(frameworksFor("C:\\ws\\src\\a.tsx", all)).toEqual(["vitest"]);
  expect(frameworksFor("/ws/a.py", all)).toEqual(["pytest"]);
  expect(frameworksFor("/ws/a.py", new Set<Framework>(["go"]))).toEqual([]);
  expect(frameworksFor("/ws/node_modules/x/a.js", all)).toEqual([]);
  expect(frameworksFor("/ws/vite.config.ts.timestamp-17-ab.mjs", all)).toEqual([]);
  expect(frameworksFor("/ws/README.md", all)).toEqual([]);
});

it("picks the pytest files that use a module, or all when it can't tell", () => {
  const tests = [
    { path: "/ws/tests/test_api.py", source: "from app.auth import login\n" },
    { path: "/ws/tests/test_db.py", source: "import app.db as db\n" },
  ];
  expect(pytestFilesFor(["/ws/app/auth.py"], tests)).toEqual(["/ws/tests/test_api.py"]);
  expect(pytestFilesFor(["/ws/app/db.py", "/ws/tests/test_api.py"], tests)).toEqual(["/ws/tests/test_db.py", "/ws/tests/test_api.py"]);
  expect(pytestFilesFor(["/ws/app/util.py"], tests)).toEqual([]);
  expect(pytestFilesFor(["/ws/tests/conftest.py"], tests)).toEqual([]);
});

it("runs what a change touches, tells when a test breaks and when all pass again", async () => {
  await toggleTestWatch();
  h.changed(["/ws/src/sum.ts"]);
  await settle();
  expect(h.commands).toHaveLength(1);
  expect(h.commands[0]).toContain("vitest related src/sum.ts --run");
  expect(said.error).not.toHaveBeenCalled();

  h.files["/ws/src/sum.ts"] = "2";
  h.report = report("failed");
  h.changed(["/ws/src/sum.ts"]);
  await settle();
  expect(said.error.mock.calls[0][0]).toBe("1 test broke");

  h.files["/ws/src/sum.ts"] = "3";
  h.report = report("passed");
  h.changed(["/ws/src/sum.ts"]);
  await settle();
  expect(said.success.mock.lastCall?.[0]).toBe("All tests pass again");
});

it("doesn't run for a file written again with the same text", async () => {
  await toggleTestWatch();
  h.changed(["/ws/src/sum.ts"]);
  await settle();
  h.changed(["/ws/src/sum.ts"]);
  await settle();
  expect(h.commands).toHaveLength(1);
});

it("keeps changes made during a run for the next one", async () => {
  await toggleTestWatch();
  let done = () => {};
  h.hold = new Promise((r) => (done = r));
  h.changed(["/ws/src/sum.ts"]);
  await settle();
  h.files["/ws/src/sum.ts"] = "2";
  h.changed(["/ws/src/sum.ts"]);
  await settle();
  expect(h.commands).toHaveLength(1);
  done();
  await settle();
  expect(h.commands).toHaveLength(2);
  stopTestWatch();
  h.files["/ws/src/sum.ts"] = "3";
  h.changed(["/ws/src/sum.ts"]);
  await settle();
  expect(h.commands).toHaveLength(2);
});
