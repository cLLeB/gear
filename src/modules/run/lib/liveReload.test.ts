import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import { reloadsFor } from "./liveReload";

describe("reloadsFor", () => {
  const roots = [{ prefix: "http://127.0.0.1:8200", root: "C:/w/site" }, { prefix: "http://127.0.0.1:8300", root: "C:/other" }];

  it("reloads the server whose folder holds the saved file", () => {
    expect(reloadsFor("C:\\w\\site\\css\\app.css", roots)).toEqual(["http://127.0.0.1:8200"]);
    expect(reloadsFor("c:/W/SITE/index.html", roots)).toEqual(["http://127.0.0.1:8200"]);
  });

  it("ignores saves elsewhere and in dependency folders", () => {
    expect(reloadsFor("C:/w/notes.md", roots)).toEqual([]);
    expect(reloadsFor("C:/w/site/node_modules/x/a.js", roots)).toEqual([]);
    expect(reloadsFor("C:/w/site/server.log", roots)).toEqual([]);
  });
});
