import { describe, expect, it } from "vitest";
import { fitScale, isImagePath, sideOf, sizeChange } from "./imageDiff";

describe("isImagePath", () => {
  it("goes by the extension", () => {
    expect(["a/B.PNG", "x.svg", "C:\\a.b\\c.ico"].every(isImagePath)).toBe(true);
    expect(["png", "a.png.ts", "x.tiff", "dir.png/file", "a.constructor"].some(isImagePath)).toBe(false);
  });
});

describe("sideOf", () => {
  it("makes an address for the picture", () => {
    expect(sideOf({ kind: "data", base64: "AA==", size: 1 }, "a.svg")).toEqual({ kind: "image", url: "data:image/svg+xml;base64,AA==", bytes: 1 });
    expect(sideOf({ kind: "missing" }, "a.png")).toEqual({ kind: "none" });
  });

  it("says why a picture can't be shown", () => {
    expect(sideOf({ kind: "large", size: null }, "a.png").kind).toBe("note");
    const pointer = btoa("version https://git-lfs.github.com/spec/v1\noid sha256:ab\nsize 12\n");
    expect(sideOf({ kind: "data", base64: pointer, size: 60 }, "a.png")).toMatchObject({ kind: "note", text: expect.stringContaining("LFS") });
  });
});

describe("fitScale", () => {
  it("shrinks large pictures and enlarges icons", () => {
    expect(fitScale([{ w: 2000, h: 500 }, { w: 1000, h: 1000 }], { w: 1000, h: 1000 })).toBe(0.5);
    expect(fitScale([{ w: 300, h: 300 }], { w: 1000, h: 1000 })).toBe(1);
    expect(fitScale([{ w: 16, h: 16 }], { w: 100, h: 90 })).toBe(5);
    expect(fitScale([{ w: 16, h: 16 }], { w: 1000, h: 1000 })).toBe(8);
    expect(fitScale([], { w: 0, h: 0 })).toBeGreaterThan(0);
  });
});

describe("sizeChange", () => {
  it("reads naturally", () => {
    expect([sizeChange(100, 88), sizeChange(1000, 1034), sizeChange(5, 5), sizeChange(0, 5)]).toEqual(["−12%", "+3.4%", "same size", ""]);
  });
});
