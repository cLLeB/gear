import { describe, expect, it } from "vitest";
import { headingSlug, lineForTop, localTarget, rehypeSourceLines, rehypeWrittenAddresses, topForLine, withoutFrontMatter } from "./model";

describe("withoutFrontMatter", () => {
  it("hides it and keeps the line numbers", () => {
    const out = withoutFrontMatter("---\ntitle: Hi\ntags: [a]\n---\n# Hello\n");
    expect(out).toBe("\n\n\n\n# Hello\n");
    expect(withoutFrontMatter("---\r\na: 1\r\n---\r\nx")).toBe("\n\n\nx");
  });

  it("leaves a rule at the top alone", () => {
    expect(withoutFrontMatter("---\n\nSome text\n\n---\n")).toBe("---\n\nSome text\n\n---\n");
    expect(withoutFrontMatter("# A\n---\nb: 1\n---\n")).toBe("# A\n---\nb: 1\n---\n");
  });
});

describe("links", () => {
  it("makes GitHub's heading anchors", () => {
    expect(headingSlug("What's new, in 2.0?")).toBe("whats-new-in-20");
    expect(headingSlug("Émile & co")).toBe("émile--co");
  });

  it("finds files relative to the document or the project", () => {
    expect(localTarget("C:\\p\\docs\\a.md", "../img/x%20y.png")).toEqual({ path: "C:/p/img/x y.png", anchor: "" });
    expect(localTarget("/p/docs/a.md", "./b.md#top")).toEqual({ path: "/p/docs/b.md", anchor: "top" });
    expect(localTarget("/p/docs/a.md", "/README.md", "/p")).toEqual({ path: "/p/README.md", anchor: "" });
    expect(localTarget("/p/a.md", "100%.png")?.path).toBe("/p/100%.png");
  });

  it("leaves everything else to the browser", () => {
    for (const h of ["https://x.y", "mailto:a@b.c", "#here", "//cdn.x/y.js", "data:image/png;base64,AA", ""]) expect(localTarget("/p/a.md", h)).toBeNull();
  });
});

describe("scroll", () => {
  const anchors = [{ line: 1, top: 0 }, { line: 5, top: 100 }, { line: 6, top: 300 }];
  const end = { line: 11, top: 800 };

  it("goes between blocks and back", () => {
    expect(topForLine(anchors, 3, end)).toBe(50);
    expect(topForLine(anchors, 5.5, end)).toBe(200);
    expect(topForLine(anchors, 99, end)).toBe(800);
    for (const line of [1, 2.5, 5, 5.75, 9]) expect(lineForTop(anchors, topForLine(anchors, line, end), end)).toBeCloseTo(line);
  });

  it("copes with an empty page", () => {
    expect(topForLine([], 4, { line: 1, top: 0 })).toBe(0);
    expect(lineForTop([], 50, { line: 1, top: 0 })).toBe(1);
  });
});

describe("rehypeSourceLines", () => {
  it("marks blocks only", () => {
    const at = (line: number) => ({ start: { line } });
    const tree = { type: "root", children: [{ type: "element", tagName: "p", position: at(3), properties: { id: "x" }, children: [{ type: "element", tagName: "em", position: at(3) }] }] };
    rehypeSourceLines()(tree);
    expect(tree.children[0].properties).toEqual({ id: "x", "data-line": 3 });
    expect(tree.children[0].children[0]).not.toHaveProperty("properties");
  });
});

describe("rehypeWrittenAddresses", () => {
  it("keeps link and image addresses as written", () => {
    const tree = { type: "root", children: [{ type: "element", tagName: "a", properties: { href: "./b.md" } }, { type: "element", tagName: "img", properties: { src: "../x.png" } }, { type: "element", tagName: "p", properties: {} }] };
    rehypeWrittenAddresses()(tree);
    expect(tree.children.map((c) => (c.properties as Record<string, unknown>)["data-written"])).toEqual(["./b.md", "../x.png", undefined]);
  });
});
