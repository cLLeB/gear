import { describe, expect, it } from "vitest";
import { goCommand, goSiblings, isPackageMain } from "./golang";

describe("Go runs", () => {
  it("finds sibling sources but not tests", () => {
    expect(goSiblings("main.go", ["main.go", "util.go", "util_test.go", "README.md"])).toEqual(["util.go"]);
  });

  it("reads the package clause past comments and build tags", () => {
    expect(isPackageMain("//go:build linux\n\n/* doc */\npackage main\n")).toBe(true);
    expect(isPackageMain("package mainly\n")).toBe(false);
    expect(isPackageMain("package util\n")).toBe(false);
  });

  it("runs the whole package when main spans files", () => {
    expect(goCommand("package main\nfunc main(){ helper() }", ["package main\nfunc helper(){}"], "go run main.go")).toBe("go run .");
  });

  it("keeps the single file otherwise", () => {
    expect(goCommand("package main\nfunc main(){}", [], "go run main.go")).toBe("go run main.go");
    expect(goCommand("package main\nfunc main(){}", ["package other"], "go run main.go")).toBe("go run main.go");
  });
});
