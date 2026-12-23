import { expect, it } from "vitest";
import { describePick, parsePick } from "./pickedElement";

const data = { url: "http://localhost:3000/", name: "button.cta", selector: "main > button", text: "Buy", html: "<button>Buy</button>", width: 80, height: 32, viewport: "1200x800", styles: { color: "red", bad: 3 }, components: ["Button", "Cart", 7], file: "src/Cart.tsx:12" };

it("describes a picked element", () => {
  const p = parsePick(JSON.stringify(data))!;
  expect(p.styles).toEqual({ color: "red" });
  const t = describePick(p);
  expect(t).toContain("Components (innermost first): Button < Cart");
  expect(t).toContain("Source: src/Cart.tsx:12");
  expect(t).toContain("  color: red");
});

it("ignores a cancelled or odd answer", () => {
  expect(parsePick('{"cancelled":true}')).toBeNull();
  expect(parsePick("{}")).toBeNull();
  expect(parsePick("x")).toBeNull();
});
