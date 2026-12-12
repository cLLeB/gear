import { describe, expect, it } from "vitest";
import { pickPort, webServe } from "./webPage";

describe("webServe", () => {
  it("serves the workspace so relative and root-relative assets resolve", () => {
    expect(webServe("C:\\w\\site\\pages\\my page.html", "C:/w", "python", true, 8123)).toEqual({
      command: "python -m http.server 8123 --bind 127.0.0.1",
      cwd: "C:/w",
      url: "http://127.0.0.1:8123/site/pages/my%20page.html",
    });
  });

  it("serves the page's folder when it is outside the workspace", () => {
    expect(webServe("/tmp/demo/index.html", "/home/me/w", "python3", false, 8200)?.cwd).toBe("/tmp/demo");
  });

  it("falls back to http-server through npx, or gives up", () => {
    expect(webServe("/w/a.html", "/w", null, true, 8300)?.command).toBe("npx --yes http-server -p 8300 -a 127.0.0.1 -c-1 .");
    expect(webServe("/w/a.html", "/w", null, false, 8300)).toBeNull();
  });
});

describe("pickPort", () => {
  it("stays in 8100–8899", () => {
    expect(pickPort(() => 0)).toBe(8100);
    expect(pickPort(() => 0.9999)).toBe(8899);
  });
});
