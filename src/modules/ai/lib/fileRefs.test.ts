import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/modules/workspace", () => ({ currentWorkspaceEnv: () => null }));

import { indexFiles, resolveFileRef } from "./fileRefs";

const index = indexFiles(["calc.py", "src/app.ts", "src/util/index.ts", "lib/index.ts", "README.md"]);
const root = "C:/proj";

describe("file names in replies", () => {
  it("finds paths from the root, with a line", () => {
    expect(resolveFileRef("src/app.ts", index, root)).toEqual({ path: "src/app.ts", line: undefined });
    expect(resolveFileRef("src/app.ts:42", index, root)).toEqual({ path: "src/app.ts", line: 42 });
    expect(resolveFileRef("src/app.ts:42:7", index, root)).toEqual({ path: "src/app.ts", line: 42 });
    expect(resolveFileRef("src/app.ts#L10-L20", index, root)).toEqual({ path: "src/app.ts", line: 10 });
    expect(resolveFileRef("./calc.py", index, root)).toEqual({ path: "calc.py", line: undefined });
    expect(resolveFileRef("src\\util\\index.ts", index, root)).toEqual({ path: "src/util/index.ts", line: undefined });
    expect(resolveFileRef("C:\\proj\\src\\app.ts:3", index, root)).toEqual({ path: "src/app.ts", line: 3 });
  });

  it("takes a bare name only when one file has it", () => {
    expect(resolveFileRef("app.ts", index, root)).toEqual({ path: "src/app.ts", line: undefined });
    expect(resolveFileRef("readme.md", index, root)).toEqual({ path: "README.md", line: undefined });
    expect(resolveFileRef("index.ts", index, root)).toBeNull();
  });

  it("leaves code that isn't a file alone", () => {
    expect(resolveFileRef("sum(xs) + 0", index, root)).toBeNull();
    expect(resolveFileRef("total(xs)", index, root)).toBeNull();
    expect(resolveFileRef("missing.ts", index, root)).toBeNull();
    expect(resolveFileRef("src/nope.ts", index, root)).toBeNull();
    expect(resolveFileRef("npm run build", index, root)).toBeNull();
  });
});
