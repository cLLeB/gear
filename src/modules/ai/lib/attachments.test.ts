import { expect, it } from "vitest";
import { readAttachment, readsPdf } from "./attachments";

const url = async (b: Blob) => `data:${b.type || "application/octet-stream"};base64,AAAA`;
const file = (parts: BlobPart[], name: string, type = "") => new File(parts, name, { type, lastModified: 1 });

it("reads text, images and PDFs", async () => {
  expect(await readAttachment(file(["hi"], "a.txt"), url)).toMatchObject({ kind: "text", text: "hi" });
  expect(await readAttachment(file(["x"], "a.png", "image/png"), url)).toMatchObject({ kind: "image", url: "data:image/png;base64,AAAA" });
  // A PDF the system gave no type to is still one.
  expect(await readAttachment(file(["%PDF"], "Paper.PDF"), url)).toMatchObject({ kind: "pdf", mediaType: "application/pdf", url: "data:application/pdf;base64,AAAA" });
  expect(readsPdf("anthropic")).toBe(true);
  expect(readsPdf("ollama")).toBe(false);
});

it("says why a file can't be attached", async () => {
  expect(await readAttachment(file([new Uint8Array([80, 75, 0, 1])], "a.zip"), url)).toEqual({ problem: "a.zip isn't text, an image or a PDF" });
  expect(await readAttachment(file(["x".repeat(200_001)], "log.txt"), url)).toMatchObject({ problem: expect.stringMatching(/too long/) });
});
