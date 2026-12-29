import { describe, expect, it } from "vitest";

import { markdownCodeText } from "./markdown-code";

describe("markdownCodeText", () => {
  it("preserves text nested inside React children for HTML-wrapped code blocks", async () => {
    const React = await import("react");

    const text = markdownCodeText([
      "\n",
      React.createElement("span", { key: "a" }, 'const client = createClient("");'),
      "\n",
      React.createElement("span", { key: "b" }, 'await client.send({ id: "example" });'),
      "\n",
    ]);

    expect(text).toBe(
      '\nconst client = createClient("");\nawait client.send({ id: "example" });\n',
    );
  });
});

describe("MarkdownCode", () => {
  it("keeps the markdown tree node off the inline code element", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { MarkdownCode } = await import("./markdown-code");
    const html = renderToStaticMarkup(React.createElement(MarkdownCode, { node: { type: "element" }, children: "calc.py" } as never));
    expect(html).toContain("calc.py");
    expect(html).not.toContain("node=");
  });
});
