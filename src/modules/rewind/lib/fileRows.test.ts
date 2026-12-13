import { describe, expect, it } from "vitest";
import type { TimelineEvent } from "./api";
import { dedupeByFile, fileLabel } from "./fileRows";

const ev = (id: number, file_path: string, ts: number) => ({ id, file_path, ts }) as unknown as TimelineEvent;

describe("rewind file rows", () => {
  it("lists a file once whichever slash it was recorded with, newest first", () => {
    const rows = dedupeByFile([ev(1, "C:\\w\\src\\a.py", 10), ev(2, "C:/w/src/a.py", 30), ev(3, "C:/w/b.py", 20)]);
    expect(rows.map((r) => r.id)).toEqual([2, 3]);
  });

  it("names the file and its folder relative to the workspace", () => {
    expect(fileLabel("C:\\w\\proj\\src\\sum.py", "C:/w/proj")).toEqual({ name: "sum.py", dir: "src" });
    expect(fileLabel("C:/w/proj/notes.txt", "C:\\w\\proj\\")).toEqual({ name: "notes.txt", dir: "" });
    expect(fileLabel("/elsewhere/x.ts", "/w/proj")).toEqual({ name: "x.ts", dir: "/elsewhere" });
  });
});
